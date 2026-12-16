// ==UserScript==
// @name         Savings City – walk mode (first person)
// @namespace    savings-city-tweaks
// @version      1.61
// @description  Adds a "Lopen" button: walk through the city in first person. Mouse to look, WASD to walk, Shift to run, scroll wheel for weapons (a number key again: the next weapon under that number), , and . for speed, R/F up and down (to 500 m), V for a top-down view, I for all keys, Esc to stop.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs the core script (savings-city-core): the renderer, scene, city data, traffic, the app's
 * helpers and sound come from there.
 *
 * How it works
 * ------------
 * - Every render call passes walk mode first (scCore.onRender): in walk mode the scene is drawn
 *   with our own perspective camera instead of the app's top-down one. The app keeps animating
 *   cars, lights and snow.
 * - The PerspectiveCamera class is taken from the renderer's VR camera (it is a subclass), so we
 *   use the app's own three.js copy and need no download.
 * - Collisions: every building is a group tagged with userData.projectId. The script measures the
 *   boxes of their parts, so it always matches what's drawn (also with the auto-layout script).
 * - While walking, the app's own mouse/keyboard handling is switched off, its HUD is hidden, and
 *   the sun's shadows and the snowfall are re-centred on you.
 * - Another script can take over moving and looking (scWalk.setDriver, used by the driving
 *   script): walk mode then asks it every frame where you are and where the camera is, passes it
 *   the keys held and the mouse movement, and hides the weapon.
 */
(function () {
  'use strict';

  // the core script, also when this script loads before it; sound through its output, which
  // follows the app's own sound button (mute + volume)
  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  const out = (ctx) => (window.scCore ? window.scCore.out(ctx) : ctx.destination);


  // ---- settings (all in tiles; one tile = 1 unit) --------------------------------------------
  const FOV = 70;                 // field of view in degrees
  const WALK_SPEED = 0.8;         // tiles per second (the , and . keys change it while walking)
  const SPEED_STEP = 1.15;        // , slower / . faster: speed × or ÷ this per press
  const START_WEAPON = 'none';    // what you hold when you start walking ('none' = empty hands)
  const RUN_FACTOR = 2.5;         // Shift multiplies the speed
  const EYE_HEIGHT = 0.155;       // eye level of the residents: sidewalk 0.036 + eyes 0.118 (null = automatic)
  const RADIUS = 0.04;            // how close you can get to walls
  const MIN_COLLIDE_HEIGHT = 0.2; // parts lower than this are ignored when picking the start spot
  const STEP_FACTOR = 0.35;       // things lower than this × eye height (curbs, paving, low hedges) can be walked over
  const CELL = 0.04;              // collision grid resolution in tiles (smaller = more precise, slower to build)
  const LOOK_SENSITIVITY = 0.0022;
  const FOG = true;               // light haze in the distance
  const SKY = '#cde7f7';          // sky colour while walking (fog fades into the same colour)
  const SHADOW_RANGE = 25;        // tiles around you that get sun shadows
  const SHOOTING = true;          // left click while walking shoots (needs the residents script)
  const SHOOT_RANGE = 25;         // tiles
  const BULLET_SPEED = 40;        // tiles per second: very fast, but you can still see it fly
  const BULLET_SIZE = 0.007;      // thickness of the bullet
  const BULLET_LENGTH = 0.06;     // stretched along its flight, so it reads as a streak
  const BULLET_MIN_DIST = 0.05;   // tiles (1 m ≈ 0.05 tile): a bullet closer to you than this is not drawn – right at the muzzle it covered the view as a grey square
  const BULLET_APPARENT = 0.0037; // radians: a bullet looks this wide at any distance (≈ 2 px on screen), see stepBullets
  const BULLET_HOLES = true;      // leave a hole where a bullet hits a building
  const HOLE_SIZE = 0.012;        // diameter of a bullet hole
  const MAX_HOLES = 500;          // the oldest disappear after this many
  const SHOOT_CARS = true;        // cars can be hit
  const DESTRUCTIBLE_PROPS = true;// trees and street lamps can be shot down
  const PROP_HITS = 2;            // hits it takes before a lamp snaps and falls over (benches, bushes, … break)
  const TREE_HITS = 6;            // hits it takes before a tree snaps and falls over
  const TREE_BURN = 18;           // seconds a tree on fire burns: its crown blackens and shrinks…
  const TREE_BURN_LEFT = 0.3;     // …to this part of its size (a charred stump of a crown on the trunk)
  const TREE_CHAR = '#2a2420';    // the colour a burnt crown ends up
  const TREE_BURST = 450;         // leaves from a tree blown apart by an explosion right next to it (× √ detail factor)
  const TREE_BURST_BUDGET = 1500; // at most this many leaves for all the trees one blast blows apart (a meteor hits many)
  const TREE_BURST_REACH = 1.2;   // × the blast's gib radius (at least 0.25 tiles): trees this close are blown apart…
  const TREE_FIRE_REACH = 3;      // …this close (at least 0.5) they may catch fire…
  const TREE_FIRE_CHANCE = 0.5;   // …with this chance
  const CAR_FLEE_BOOST = 2.2;     // a hit car drives this many times its normal speed…
  const CAR_FLEE_SECONDS = 8;     // …for this long, to get away from you
  const CAR_HITS = 5;             // on this hit the car is dead: it stops for good (before that it flees, faster)
  const CAR_EXPLOSIVE = 0.25;     // share of cars that can explode at all (decided at that hit); the rest only stop…
  const CAR_EXPLODE_CHANCE = 0.2; // …and those go up with this chance per bullet from then on (burn out, stay put as a wreck)
  const CAR_ABANDON_CHANCE = 0.6; // when it stops: chance the people inside jump out and run (else they stay in)
  const CAR_BLAST_HITS = 2;       // a car caught by another car's explosion takes this many hits; dead by then: it catches fire
  const CAR_OCCUPANTS = [1, 2];   // people inside a car that explodes (none in parked or abandoned cars)
  const CAR_BURN_SECONDS = 25;    // how long the wreck keeps burning
  const CAR_BLAST_GIB_RADIUS = 0.3;   // ≈ 6 m: residents this close to an exploding car are blown apart
  const CAR_BLAST_KNOCK_RADIUS = 1.3; // ≈ 26 m: …this close they're knocked down (dead)
  const CAR_BLAST_PANIC_RADIUS = 5;   // ≈ 100 m: …this close they run away screaming
  const CAR_BLAST_PROP_RADIUS = 0.6;  // trees and lamps this close fall over
  const CAR_BLAST_CAR_RADIUS = 0.5;   // other cars this close take a hit (enough of them: a chain reaction)
  const CAR_FIRE_FUSE = [4, 7];   // a car set on fire (flamethrower) burns this many seconds before it explodes
  const BLACK_SMOKE = 1;          // amount of black smoke from burning wrecks (0 = the old grey puffs)
  const SMOKE_HEIGHT = 1.5;       // tiles: about how high the black smoke column rises before it's gone (the core's puffs are gone by 1.5)
  // Distances in tiles. A car is 0.22 long (≈ 4.5 m), so 1 tile ≈ 20 m.
  const BLAST_KNOCK_RADIUS = 0.6; // ≈ 12 m: residents this close fall over
  const BLAST_PANIC_RADIUS = 3;   // ≈ 60 m: residents this close run away
  const PANIC_SECONDS = 12;       // how long they keep running
  const SHOT_PANIC_RADIUS = 0.25; // ≈ 5 m: residents this close to you when you fire (any weapon) run away from you
  const SHOT_PANIC_SECONDS = 8;
  const SOUND = true;
  const SHOW_GUN = true;          // the weapon in view, with recoil and muzzle flash when you shoot
  const FIRE_INTERVAL = 0.14;     // pistol: seconds between shots (time for the recoil animation)
  const MINIGUN_RATE = 20;        // minigun: shots per second while the button is held
  const MINIGUN_SPINUP = 0.5;     // seconds the barrels need to spin up before it fires
  const MINIGUN_SPINDOWN = 1.5;   // seconds to spin down after letting go
  const MINIGUN_SPIN_SPEED = 45;  // barrel rotation at full speed (radians per second)
  const MINIGUN_SPREAD = 1.5;     // degrees: bullets spray a little around the crosshair
  const AK_RATE = 10;             // AK-47: shots per second while the button is held (600 a minute)
  const AK_MAG = 30;              // rounds in a magazine; when it's empty the gun reloads by itself
  const AK_RELOAD = 2.2;          // seconds a reload takes (magazine out, new one rocked in, bolt racked)
  const AK_SPREAD = [0.3, 2.4];   // degrees: the first shot lands on the crosshair, a long burst sprays up to this
  const AK_CLIMB = 0.004;         // radians the view climbs per shot (recoil to pull down against)
  // Weapon slots: a number key selects the first weapon of its group, the same key again the next
  // one (round). The scroll wheel and Q go through all weapons in this order. A weapon from another
  // script that isn't listed here keeps the key it brings (def.key).
  const WEAPON_SLOTS = {
    Digit1: ['pistol'],
    Digit2: ['ak47', 'minigun'],
    Digit3: ['rocket'],
    Digit4: ['flamethrower'],
    Digit5: ['balloon', 'cryo', 'skinner'],    // the nasties
    Digit6: ['yuletide', 'blackhole', 'c4'],   // grenades and explosives
  };
  const GUN_BOB = 1;              // how much the gun bobs while walking and lags behind when you look (0 = still)
  const START_FACING = 'street';  // starting at a building: 'street' = back to the door, looking away; 'building' = look at it
  const OPEN_GROUND = 1;           // tiles: double-click the ground at least this far from roads and buildings to start walking there, facing the city centre
  const MAX_EYE = 25;             // tiles: R takes you up to here (≈ 500 m)
  const CLIMB_RATE = 0.8;         // R/F: height changes by (0.4 + this × height) tiles per second, so going up high doesn't take ages
  const TOP_DOWN_HEIGHT = 5;      // V (top-down flight) lifts you to at least this height (≈ 100 m)
  const SUN_DISC = true;          // the sun as a disc in the sky, where the light comes from
  const RADAR_RANGE = 4;          // tiles shown on the radar (1 tile ≈ 20 m: 80 m), top left, turning with your view
  const RADAR_SIZE = 150;         // px across
  const RADAR_ARROWS = 30;        // enemies further than the radar but within this many tiles: an arrow on the screen's edge
  const SUN_SIZE = 0.53;          // its apparent diameter in degrees (the real sun: 0.53°)
  const SUN_GLOW = 7;             // a soft glow around it, this many times its radius (0 = none)
  // ---------------------------------------------------------------------------------------------

  let renderer = null;
  let appCamera = null, appScene = null;
  let cam = null;                 // our first-person camera
  let walking = false;

  // ---------- 0. parked cars on parking lots ----------
  // Cars standing on parking lots are not traffic: the app copies its car shape into the parking
  // lot's ground mesh (clone → rotateY → translate(x, 0.03, z)). To make them shootable we note
  // where those copies go, on BufferGeometry's prototype (from the core: scCore.onGeometryProto).
  const parkedCars = new Map();   // "x,z" → { x, z, heading, isStatic: true }
  function looksLikeCar(g) {
    const p = g.attributes && g.attributes.position;
    if (!p || p.count < 60 || p.count > 4000) return false;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    // the app's cars: 0.22 long (x), 0.105 wide plus tyres (z), up to ~0.13 high, centred, standing on y = 0
    return Math.abs(x0 + 0.11) < 0.015 && Math.abs(x1 - 0.112) < 0.015 && z1 - z0 > 0.095 && z1 - z0 < 0.135 &&
      Math.abs(z0 + z1) < 0.02 && y0 > -0.002 && y0 < 0.01 && y1 > 0.1 && y1 < 0.145;
  }
  function patchGeometry(proto) {
    const rotateY = proto.rotateY, translate = proto.translate;
    proto.rotateY = function (a) {
      if (this.__scCarTurn !== undefined || looksLikeCar(this)) this.__scCarTurn = (this.__scCarTurn || 0) + a;
      return rotateY.apply(this, arguments);
    };
    proto.translate = function (x, y, z) {
      if (this.__scCarTurn !== undefined && Math.abs(y - 0.03) < 1e-6) {
        const key = `${x.toFixed(3)},${z.toFixed(3)}`;
        if (!parkedCars.has(key)) parkedCars.set(key, { x, z, heading: -this.__scCarTurn, isStatic: true });
      }
      return translate.apply(this, arguments);
    };
  }
  whenCore((c) => c.onGeometryProto(patchGeometry));

  // ---------- 1. every render call passes here first (the core's onRender) ----------
  // The app adds all its layers in one call: scene.add(greenery, …, carBatchGroup, overlayGroup).
  // The last one, the overlay (scCore.overlay), holds the selection and hover highlights; it's
  // hidden while walking.
  // Fallback: a layer holding the selection haze (white, see-through, no depth writing).
  function findOverlay(sc) {
    for (const g of sc.children) {
      let hit = false;
      g.traverse((o) => { const m = o.material; if (!hit && m && !Array.isArray(m) && m.transparent && m.depthWrite === false && m.polygonOffset && m.opacity > 0.2 && m.opacity < 0.35) hit = true; });
      if (hit) return g;
    }
    return null;
  }

  whenCore((c) => c.onRender((scene, camera, orig) => {
    renderer = c.renderer;
    if (scene && scene.isScene && camera && (camera === c.camera || camera.isOrthographicCamera)) { appScene = scene; appCamera = c.camera || camera; }
    // only the app's own view is drawn from the eye: its other passes of the scene (the night map's
    // top-down look at what blocks the lamps' light) keep their camera – with ours, every lamp's
    // light went out as soon as a lamp fell and the night map was drawn again
    if (!(walking && scene === appScene && camera === appCamera && cam)) return false;
    stepWalk(scene);
    const ov = c.overlay || findOverlay(scene);
    const vis = ov ? ov.visible : null;
    if (ov) ov.visible = false;                    // no selection/hover highlight while walking
    try { orig(scene, cam); } finally { if (ov) ov.visible = vis; drawGun(orig); }
    return true;
  }));

  function makeCamera() {
    // ArrayCamera (used for VR) extends PerspectiveCamera – take its parent class.
    const arrayCam = renderer.xr && renderer.xr.getCamera && renderer.xr.getCamera();
    const Perspective = arrayCam && Object.getPrototypeOf(arrayCam.constructor.prototype).constructor;
    if (!Perspective || !new Perspective().isPerspectiveCamera) throw new Error('PerspectiveCamera not found');
    const c = new Perspective(FOV, 1, 0.01, 400);
    c.rotation.order = 'YXZ';
    return c;
  }

  // ---------- 2. colliders from the drawn buildings ----------
  // A fine grid (CELL tiles per cell) marks where walls actually stand. It is made from the
  // buildings' triangles: only wall-like parts between knee and eye height block you, so plots,
  // paving, lawns and sidewalks stay walkable right up to the facade.
  let boxes = [];              // [x0, z0, x1, z1, top] per part – for the start spot and tallest building
  let grid = null;             // { x0, z0, w, h, cells: Uint8Array }
  let gridSig = '';
  let checkedAt = 0;

  // another script (nuke) changed the buildings' shapes: rebuild the walls at the next check
  window.addEventListener('sc:geometry-changed', () => { gridSig = ''; checkedAt = 0; propSig = ''; propsAt = 0; });

  function buildingGroups() {
    const gs = [];
    appScene.traverse((g) => { if (g.userData && g.userData.projectId !== undefined) gs.push(g); });
    return gs;
  }
  const signature = (gs) => gs.map((g) => `${g.userData.projectId}@${g.position.x},${g.position.z}:${g.children.length}`).join('|');

  // Calls fn(meshLike, worldMatrix) for every mesh (and every instance of an instanced mesh).
  function eachMesh(groups, fn) {
    const M = appCamera.matrixWorld.constructor;
    const m = new M();
    for (const g of groups) {
      g.updateWorldMatrix(true, true);
      g.traverse((o) => {
        if (!(o.isMesh || o.isInstancedMesh) || !o.geometry || !o.geometry.attributes.position) return;
        if (o.isInstancedMesh) {
          for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.premultiply(o.matrixWorld); fn(o, m); }
        } else fn(o, o.matrixWorld);
      });
    }
  }

  let wallCells = new WeakMap();     // geometry → { sig, cells }, reused when sc:geometry-changed forces a rebuild
  let lastGroupsSig = '';
  // a mesh as placed, and its attributes' versions (three counts every needsUpdate: changes in place show)
  const attrIds = new WeakMap();
  let attrNo = 0;
  const attrSig = (b) => { if (!b) return '-'; let id = attrIds.get(b); if (!id) attrIds.set(b, id = ++attrNo); return id + 'v' + b.version; };
  const meshSig = (o, mw) => {
    const g = o.geometry, a = g.attributes;
    return mw.elements.join() + '|' + attrSig(a.position) + ',' + attrSig(a.color) + ',' + attrSig(g.index) + ',' + (g.drawRange ? g.drawRange.start + ':' + g.drawRange.count : '');
  };

  function buildColliders(force) {
    const groups = buildingGroups();
    const sig = signature(groups);
    if (!force && sig === gridSig) return;
    if (sig !== lastGroupsSig) wallCells = new WeakMap();      // buildings came or went (the city loading): all read again
    lastGroupsSig = sig;
    gridSig = sig;
    const V = appCamera.position.constructor;      // three's Vector3
    const v = new V(), A = new V(), B = new V(), C = new V();

    // pass 1: part boxes
    const out = [];
    eachMesh(groups, (o, mw) => {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(mw);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y1 = Math.max(y1, v.y); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
      }
      if (y1 < MIN_COLLIDE_HEIGHT || x1 - x0 > 30 || z1 - z0 > 30) return;
      out.push([x0, z0, x1, z1, y1]);
    });
    boxes = out;
    if (!boxes.length) { grid = null; return; }
    if (!eyeSet) { const tops = boxes.map((b) => b[4]).sort((a, b) => a - b); eye = EYE_HEIGHT ?? Math.min(0.5, Math.max(0.05, tops[0] * 0.5)); eyeSet = true; }

    // pass 2: rasterise wall triangles into the grid
    const gx0 = Math.floor(Math.min(...boxes.map((b) => b[0]))) - 2, gz0 = Math.floor(Math.min(...boxes.map((b) => b[1]))) - 2;
    const gx1 = Math.ceil(Math.max(...boxes.map((b) => b[2]))) + 2, gz1 = Math.ceil(Math.max(...boxes.map((b) => b[3]))) + 2;
    const w = Math.ceil((gx1 - gx0) / CELL), h = Math.ceil((gz1 - gz0) / CELL);
    if (w * h > 16e6) { grid = null; return; }
    const cells = new Uint8Array(w * h), stamp = new Uint32Array(w * h);
    const knee = eye * STEP_FACTOR, head = eye;
    const gridKey = [gx0, gz0, w, h, knee, head].join();
    let mine = null, meshNo = 0;
    const mark = (x, z) => {
      const i = Math.floor((x - gx0) / CELL), j = Math.floor((z - gz0) / CELL);
      if (i >= 0 && j >= 0 && i < w && j < h) { const c = j * w + i; cells[c] = 1; if (mine && stamp[c] !== meshNo) { stamp[c] = meshNo; mine.push(c); } }
    };
    const line = (p, q) => {
      const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / (CELL * 0.5)));
      for (let k = 0; k <= n; k++) { const t = k / n; mark(p.x + (q.x - p.x) * t, p.z + (q.z - p.z) * t); }
    };
    // the cells a mesh marks are kept per geometry (with its place, attributes and the grid):
    // after one building changed, only that one is read again
    eachMesh(groups, (o, mw) => {
      const sig = o.isInstancedMesh ? null : gridKey + '|' + meshSig(o, mw);
      const kept = sig && wallCells.get(o.geometry);
      if (kept && kept.sig === sig) { for (const c of kept.cells) cells[c] = 1; return; }
      meshNo++; mine = sig ? [] : null;
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const nTri = (idx ? idx.count : pos.count) / 3;
      for (let t = 0; t < nTri; t++) {
        const ia = idx ? idx.getX(3 * t) : 3 * t, ib = idx ? idx.getX(3 * t + 1) : 3 * t + 1, ic = idx ? idx.getX(3 * t + 2) : 3 * t + 2;
        A.fromBufferAttribute(pos, ia).applyMatrix4(mw);
        B.fromBufferAttribute(pos, ib).applyMatrix4(mw);
        C.fromBufferAttribute(pos, ic).applyMatrix4(mw);
        const lo = Math.min(A.y, B.y, C.y), hi = Math.max(A.y, B.y, C.y);
        if (hi < knee || lo > head) continue;            // below the knee (paving, lawn) or above your head
        if (hi - lo < 0.01) continue;                    // flat: floors and roofs don't block, walls do
        line(A, B); line(B, C); line(C, A);
      }
      if (sig) wallCells.set(o.geometry, { sig, cells: Uint32Array.from(mine) });
      mine = null;
    });
    grid = { x0: gx0, z0: gz0, w, h, cells };
  }

  // the mountains around the city (savings-city-mountains): terrain height, 0 without them
  const hill = (x, z) => (window.scMountains ? window.scMountains.heightAt(x, z) : 0);
  // a crater (core): you walk down into it; the eye height stays the same above its ground
  const dip = (x, z) => { const c = window.scCore && window.scCore.craters; return c && c.count ? c.heightAt(x, z) : 0; };
  let sink = 0, sinkV = 0;

  function blocked(x, z) {
    if (hill(x, z) > 0.05) return true;
    if (!grid) return false;
    const r = Math.ceil(RADIUS / CELL);
    const ci = Math.floor((x - grid.x0) / CELL), cj = Math.floor((z - grid.z0) / CELL);
    for (let j = cj - r; j <= cj + r; j++) {
      if (j < 0 || j >= grid.h) continue;
      for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || i >= grid.w) continue;
        if (grid.cells[j * grid.w + i] && Math.hypot((i + 0.5) * CELL + grid.x0 - x, (j + 0.5) * CELL + grid.z0 - z) < RADIUS + CELL * 0.71) return true;
      }
    }
    return false;
  }

  // ---------- 3. walking ----------
  const keys = new Set();
  let yaw = 0, pitch = 0, speed = WALK_SPEED, eye = 0.15, eyeSet = false, lastT = 0;
  let topDown = false, maxTop = Infinity;   // top-down flight (V); the tallest building's top (above it nothing blocks you)
  const pos = { x: 0, z: 0 };
  const stick = { x: 0, y: 0 };       // touch joystick (-1..1)

  const inBox = (x, z, m) => boxes.some((b) => x > b[0] - m && x < b[2] + m && z > b[1] - m && z < b[3] + m);

  function startPosition() {
    if (!boxes.length) return;
    // city centre = middle of all buildings; tallest building = what we look at
    let sx = 0, sz = 0, tall = boxes[0];
    for (const b of boxes) { sx += (b[0] + b[2]) / 2; sz += (b[1] + b[3]) / 2; if (b[4] > tall[4]) tall = b; }
    const cx = sx / boxes.length, cz = sz / boxes.length;
    // nearest free spot to the centre (spiral outward)
    let best = null;
    for (let r = 0; r < 40 && !best; r += 0.25) {
      for (let a = 0; a < 16; a++) {
        const x = cx + r * Math.cos(a * Math.PI / 8), z = cz + r * Math.sin(a * Math.PI / 8);
        if (!inBox(x, z, 0.3)) { best = [x, z]; break; }
      }
    }
    if (best) [pos.x, pos.z] = best; else { pos.x = cx; pos.z = cz + 20; }
    const tx = (tall[0] + tall[2]) / 2 - pos.x, tz = (tall[1] + tall[3]) / 2 - pos.z;
    yaw = Math.atan2(-tx, -tz);   // camera looks down -Z at yaw 0
    pitch = 0.08;
  }

  function stepWalk(scene) {
    const now = performance.now();
    const dt = Math.min(0.1, lastT ? (now - lastT) / 1000 : 0);
    lastT = now;
    if (now - checkedAt > 2000) { checkedAt = now; buildColliders(false); maxTop = boxes.reduce((m, b) => Math.max(m, b[4]), 0); }   // rebuilt only when buildings change
    if (DESTRUCTIBLE_PROPS && now - propsAt > 3000) { propsAt = now; try { scanProps(); } catch (e) { console.warn('[walk] trees/lamps', e); } }
    stepBullets(dt);
    if (SHOOTING) stepWeapons(dt);
    if (now - radarAt > 50) { radarAt = now; try { drawRadar(); } catch (e) { if (!drawRadar.warned) { drawRadar.warned = true; console.warn('[walk] radar', e); } } }

    // someone else moves you (a car): it says where you are and where the camera looks from
    if (driver) {
      let v = null;
      try { v = driver.step(dt, keys, driverLook); } catch (e) { console.warn('[walk] driver', e); }
      driverLook.x = driverLook.y = 0;
      if (v) { pos.x = v.x; pos.z = v.z; eye = v.eye ?? eye; yaw = v.yaw; pitch = v.pitch; }
      const c = (v && v.cam) || { x: pos.x, y: eye + sink, z: pos.z };
      const el = renderer.domElement;
      cam.aspect = (el.clientWidth || 1) / (el.clientHeight || 1);
      fitDepth();
      cam.position.set(c.x, c.y, c.z);
      cam.rotation.set(pitch, yaw, (v && v.roll) || 0);
      cam.updateMatrixWorld();
      followView();
      return;
    }

    // movement relative to where you look
    let f = 0, s = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) s += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) s -= 1;
    f += -stick.y; s += stick.x;
    const len = Math.hypot(f, s);
    if (len > 1) { f /= len; s /= len; }
    // above every roof (or flying top-down) nothing is in the way, and you move faster the higher you are
    const flying = topDown || eye > maxTop + 0.05;
    const sp = speed * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN_FACTOR : 1) * dt * (flying ? Math.max(1, eye) : 1);
    const dx = (-Math.sin(yaw) * f + Math.cos(yaw) * s) * sp;
    const dz = (-Math.cos(yaw) * f - Math.sin(yaw) * s) * sp;
    // slide along walls: try each axis separately (landed inside a wall: free until you're out)
    const px = pos.x, pz = pos.z;
    const stuck = !flying && blocked(pos.x, pos.z);
    const can = (x, z) => (flying ? hill(x, z) < eye - 0.05 : stuck || !blocked(x, z));
    if (can(pos.x + dx, pos.z)) pos.x += dx;
    if (can(pos.x, pos.z + dz)) pos.z += dz;
    gunMotion.dt = dt; gunMotion.moved = Math.hypot(pos.x - px, pos.z - pz);
    const climb = (0.4 + CLIMB_RATE * eye) * dt;
    if (keys.has('KeyR')) eye = Math.min(MAX_EYE, eye + climb);
    if (keys.has('KeyF')) eye = Math.max(topDown ? 0.5 : 0.03, eye - climb);
    const ground = hill(pos.x, pos.z);
    if (ground > 0) eye = Math.max(eye, ground + 0.1);
    const under = flying ? 0 : dip(pos.x, pos.z);
    if (under < sink - 0.001) { sinkV -= 6 * dt; sink = Math.max(under, sink + sinkV * dt); }   // over the edge: you fall
    else { sink = under; sinkV = 0; }

    const el = renderer.domElement;
    cam.aspect = (el.clientWidth || 1) / (el.clientHeight || 1);
    fitDepth();
    cam.position.set(pos.x, eye + sink, pos.z);
    cam.rotation.set(pitch, yaw, 0);   // top-down: pitch is straight down, so W = up on screen
    cam.updateMatrixWorld();
    followView();
  }

  // The near plane grows with the height: with 0.01 at 100 m up, the depth buffer can't tell the
  // asphalt from the ground under it any more and roads flicker away. Fog and the camera's reach
  // grow too, so the city doesn't vanish into haze from up high.
  function fitDepth() {
    const h = eye;
    cam.near = Math.min(0.5, Math.max(0.01, h * 0.02));
    cam.far = 400 + h * 8;
    cam.updateProjectionMatrix();
    if (walkFog && appScene && appScene.fog === walkFog) { walkFog.near = 12 + h * 3; walkFog.far = 55 + h * 8; }
  }

  function followView() {
    // sun shadows around you instead of around the app's view
    if (sun) {
      // the light comes from where the sun disc is (sunDir: the app's direction, kept on the
      // horizon at night); the shadowed area grows with your height
      const range = SHADOW_RANGE * Math.max(1, eye / 4);
      const d = sunDir(true), dist = 48 + range;
      if (d) sun.position.set(pos.x + d[0] * dist, d[1] * dist, pos.z + d[2] * dist);
      else sun.position.set(pos.x - 18, 40, pos.z + 26);
      sun.target.position.set(pos.x, 0, pos.z);
      sun.target.updateMatrixWorld();
      const sc = sun.shadow.camera;
      sc.left = sc.bottom = -range; sc.right = sc.top = range;
      if (sunSaved) sc.far = Math.max(sunSaved.far, dist + range * 1.5);
      sc.updateProjectionMatrix();
    }
    placeSun();
    // snowfall around you (the app re-centres it on its own view every frame)
    for (const u of snowUniforms) {
      u.uCenter.value.set(pos.x, 0, pos.z);
      u.uBox.value.set(14, 5, 14);
      u.uSize.value = 2.5 * renderer.getPixelRatio();
    }
  }

  // ---------- sky: a dome around you with a gradient; at night it is dark and full of stars ----------
  // The gradient follows the sun's altitude: day (blue to pale at the horizon), dusk and dawn (an
  // orange glow at the horizon, a violet-blue above), night (near black, stars that twinkle).
  // The dome is one mesh with vertex colours, centred on the camera, drawn first.
  const SKY_DOME = true;          // a gradient sky while walking (off: the flat SKY colour)
  const SKY_STARS = 420;          // stars on the dome (they show at night)
  const SKY_RADIUS = 300;         // the dome's distance from you (the camera reaches 400)
  const SKY_RINGS = 18, SKY_SEGS = 40;   // the dome's resolution
  const SKY_PALETTE = {           // colours (hex)
    dayTop: '#3d7fd6', dayHorizon: '#cde7f7',
    duskTop: '#3b4a8e', glow: '#ff8a4a',   // dusk and dawn: violet-blue above, orange at the horizon
    nightTop: '#02040c', nightHorizon: '#0b1331',
  };
  const DEG = Math.PI / 180;
  // hex (sRGB) → linear RGB: vertex colours go to the screen through the renderer's colour conversion
  const hexRGB = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
  const PAL = Object.fromEntries(Object.entries(SKY_PALETTE).map(([k, v]) => [k, hexRGB(v)]));
  const mixRGB = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const smoothstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const skyRnd = (a, b) => a + Math.random() * (b - a);
  let skyMesh = null, skySun = null, skyOverride = null, skyAcc = 0, skyT = 0;
  let skyVertKind = null, skyCol = null, skyStarTint = [], skyStarInfo = [];
  let skyStarCols = null;

  // colour of the sky at an elevation (degrees above the horizon), for a day-ness (0 night … 1 day)
  // and the twilight amount (1 around sunrise and sunset)
  function skyRGB(elev, dayness, tw) {
    const e = Math.max(0, elev);
    const up = smoothstep(0, 42, e), hz = Math.exp(-((e / 24) ** 2));   // hz: 1 at the horizon, fading up
    const night = mixRGB(PAL.nightHorizon, PAL.nightTop, up);
    const day = mixRGB(PAL.dayHorizon, PAL.dayTop, up);
    const c = mixRGB(night, day, dayness);
    return mixRGB(c, mixRGB(PAL.glow, PAL.duskTop, up), tw * (0.3 + 0.7 * hz));
  }

  // the app's real sun direction (a unit vector towards the sun, updated by the app's clock every
  // 250 ms); null until the core has found the app's city view
  function appSunDir() {
    try {
      const v = window.scCore && typeof window.scCore.view === 'function' && window.scCore.view();
      const d = v && v.sunDirection;
      return d && typeof d.x === 'number' && Math.hypot(d.x, d.y, d.z) > 1e-6 ? d : null;
    } catch (e) { return null; }
  }

  // The sun's real altitude for the app's clock (the same low-precision formula the app uses). The
  // app's sunDirection can't be used for this: it keeps the light at the horizon all night (y ≥ 0).
  const SKY_LAT = 52.2, SKY_LON = 5.3;   // somewhere in the middle of the Netherlands: close enough for the sky
  function solarAltitude(ms) {
    const r = (ms - Date.UTC(2000, 0, 1, 12)) / 864e5;
    const M = (357.529 + 0.98560028 * r) * DEG;
    const L = (280.459 + 0.98564736 * r + 1.915 * Math.sin(M) + 0.02 * Math.sin(2 * M)) * DEG;
    const e = (23.439 - 3.6e-7 * r) * DEG;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const H = (280.46061837 + 360.98564736629 * r) * DEG + SKY_LON * DEG - ra, lat = SKY_LAT * DEG;
    return Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H)) / DEG;
  }

  // the sun's altitude in degrees. Not from the light itself: walk mode moves that around you.
  function sunAltitude() {
    if (skyOverride !== null) return skyOverride;
    try {
      const v = window.scCore && typeof window.scCore.view === 'function' && window.scCore.view();
      const ms = v && typeof v.clock === 'function' ? +v.clock() : NaN;
      if (Number.isFinite(ms)) return solarAltitude(ms);
    } catch (e) { /* fall back below */ }
    const d = appSunDir();
    if (d) return Math.asin(Math.max(-1, Math.min(1, d.y / Math.hypot(d.x, d.y, d.z)))) / DEG;
    if (!skySun || !skySun.target) return 40;
    const p = skySun.position, t = skySun.target.position;
    const dx = p.x - t.x, dy = p.y - t.y, dz = p.z - t.z, l = Math.hypot(dx, dy, dz);
    return l < 1e-9 ? 40 : Math.asin(dy / l) / DEG;
  }

  // Where the sun is, as a unit vector [x, y, z] towards it. The azimuth is the app's (its light
  // follows the clock); the elevation too while the sun is up, so the disc sits exactly where the
  // shadows come from. Below the horizon the app keeps its light on the horizon; the disc sinks
  // with the real altitude instead. forLight: never below the horizon (the light).
  function sunDir(forLight) {
    const d = appSunDir(), alt = sunAltitude();
    let ax = -0.6, az = 0.8;                    // no app sun yet: somewhere south-west
    let elev = alt;
    if (d) {
      const l = Math.hypot(d.x, d.y, d.z), hl = Math.hypot(d.x, d.z);
      if (hl > 1e-6) { ax = d.x / hl; az = d.z / hl; }
      if (skyOverride === null && alt > 0) elev = Math.asin(Math.max(-1, Math.min(1, d.y / l))) / DEG;
    } else if (skyOverride === null) return null;
    if (forLight) elev = Math.max(0, elev);
    const ce = Math.cos(elev * DEG);
    return [ax * ce, Math.sin(elev * DEG), az * ce];
  }

  // ---------- the sun: a disc of the real sun's apparent size, with a soft glow ----------
  // Its colour is the app's light colour (white at noon, orange and red low down, like the light
  // on the buildings); it sinks below the horizon and fades out there.
  let sunDisc = null, sunHalo = null;
  function buildSun(K) {
    const N = 48, pos = [], col = [];
    const ring = (r, a) => [r * Math.cos(a), r * Math.sin(a), 0];
    // the disc: a fan of radius 1 (scaled to size), one colour
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
      pos.push(0, 0, 0, ...ring(1, a0), ...ring(1, a1));
    }
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(pos), 3));
    sunDisc = new K.Mesh(g, flatMat(K, { transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    // the glow: bright in the middle, fading to nothing at the edge (added light)
    const hp = [], hc = [], steps = [[0, 1], [0.12, 0.55], [0.3, 0.22], [0.6, 0.06], [1, 0]];
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
      for (let k = 0; k < steps.length - 1; k++) {
        const [r0, v0] = steps[k], [r1, v1] = steps[k + 1];
        const p00 = ring(r0, a0), p01 = ring(r0, a1), p10 = ring(r1, a0), p11 = ring(r1, a1);
        for (const [p, v] of [[p00, v0], [p10, v1], [p11, v1], [p00, v0], [p11, v1], [p01, v0]]) { hp.push(...p); hc.push(v, v, v); }
      }
    }
    const hg = new K.Geometry();
    hg.setAttribute('position', new K.Attr(new Float32Array(hp), 3));
    hg.setAttribute('color', new K.Attr(new Float32Array(hc), 3));
    sunHalo = new K.Mesh(hg, flatMat(K, { vertexColors: true, transparent: true, blending: 2, depthWrite: false, fog: false, toneMapped: false }));
    for (const m of [sunDisc, sunHalo]) { m.frustumCulled = false; m.name = 'sc-walk-sun'; }
    sunDisc.renderOrder = -998; sunHalo.renderOrder = -999;
  }

  // colour and visibility (with the sky, 20× a second)
  function colourSun(alt) {
    if (!sunDisc) return;
    const light = sun || skySun, c = light && light.color;
    let rgb = c ? [c.r, c.g, c.b] : [1, 0.95, 0.85];
    const m = Math.max(rgb[0], rgb[1], rgb[2], 1e-6);
    rgb = rgb.map((v) => v / m);
    const r = SUN_SIZE / 2;
    const vis = smoothstep(-r, r, alt) * (sunDir(false) ? 1 : 0);
    sunDisc.visible = sunHalo.visible = vis > 0.001;
    sunDisc.material.color.setRGB(rgb[0], rgb[1], rgb[2]);
    sunDisc.material.opacity = vis;
    const glow = 0.5 * vis * (0.6 + 0.4 * (1 - smoothstep(10, 40, alt)));   // a bigger glow when it's low
    sunHalo.material.color.setRGB(rgb[0] * glow, rgb[1] * glow, rgb[2] * glow);
    sunHalo.visible = sunHalo.visible && SUN_GLOW > 0;
  }

  // on the sky, in the sun's direction, facing you (every frame: it must not lag while you fly)
  function placeSun() {
    if (!sunDisc || !sunDisc.visible || !cam) return;
    const d = sunDir(false); if (!d) return;
    const R = SKY_RADIUS * 0.97, rad = R * Math.tan((SUN_SIZE / 2) * DEG);
    for (const [m, k] of [[sunDisc, 1], [sunHalo, SUN_GLOW]]) {
      m.position.set(cam.position.x + d[0] * R, cam.position.y + d[1] * R, cam.position.z + d[2] * R);
      m.scale.setScalar(rad * Math.max(k, 1e-3));
      m.lookAt(cam.position);
      m.updateMatrixWorld();
    }
  }

  // An unlit material. The core only finds MeshBasicMaterial when the app already uses one (a
  // summer day has none), so otherwise: a Lambert material whose shader skips the lighting.
  function flatMat(K, params) {
    if (K.Basic) return new K.Basic(params);
    const m = new K.Lambert(params);
    m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace(/vec3 outgoingLight = [^;]*;/, 'vec3 outgoingLight = diffuseColor.rgb;'); };
    m.customProgramCacheKey = () => 'sc-walk-unlit';
    return m;
  }

  function buildSky() {
    const K = window.scCore && window.scCore.classes && window.scCore.classes();
    if (!K || !K.Geometry || !K.Attr || !(K.Basic || K.Lambert) || !K.Mesh || !K.Color) return false;
    const R = SKY_RADIUS, pos = [], kind = [];
    const elevOf = (i) => -8 + (98 * i) / SKY_RINGS;                      // degrees; the bottom ring sits under the ground
    const at = (e, a) => [R * Math.cos(e) * Math.cos(a), R * Math.sin(e), R * Math.cos(e) * Math.sin(a)];
    for (let j = 0; j < SKY_SEGS; j++) {
      const a0 = (j / SKY_SEGS) * Math.PI * 2, a1 = ((j + 1) / SKY_SEGS) * Math.PI * 2;
      for (let i = 0; i < SKY_RINGS; i++) {
        const e0 = elevOf(i) * DEG, e1 = elevOf(i + 1) * DEG;
        const v00 = at(e0, a0), v01 = at(e0, a1), v10 = at(e1, a0), v11 = at(e1, a1);
        for (const [v, r] of [[v00, i], [v10, i + 1], [v11, i + 1], [v00, i], [v11, i + 1], [v01, i]]) { pos.push(...v); kind.push(r); }
      }
    }
    // stars: small quads flat on the dome, in the upper half
    for (let k = 0; k < SKY_STARS; k++) {
      const el = Math.asin(skyRnd(0.04, 1)), az = skyRnd(0, Math.PI * 2);
      const d = [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
      // two directions flat on the dome, both at right angles to the star's direction d
      let u = [d[2], 0, -d[0]], ul = Math.hypot(u[0], u[2]);
      if (ul < 1e-4) { u = [1, 0, 0]; ul = 1; }
      u = [u[0] / ul, 0, u[2] / ul];
      const v = [d[1] * u[2], d[2] * u[0] - d[0] * u[2], -d[1] * u[0]];   // d × u (unit, since d ⟂ u)
      const s = R * skyRnd(0.0012, 0.0022) * (Math.random() < 0.12 ? 1.7 : 1);   // half size: a pixel or two
      const corner = (a, b) => [d[0] * R + (u[0] * a + v[0] * b) * s, d[1] * R + (u[1] * a + v[1] * b) * s, d[2] * R + (u[2] * a + v[2] * b) * s];
      const c0 = corner(-1, -1), c1 = corner(1, -1), c2 = corner(1, 1), c3 = corner(-1, 1);
      for (const q of [c0, c1, c2, c0, c2, c3]) { pos.push(...q); kind.push(-(k + 1)); }
      skyStarInfo.push({ el: el / DEG, b: skyRnd(0.35, 1) ** 2, tw: skyRnd(0.6, 2.4), ph: skyRnd(0, 6.28) });
      skyStarTint.push(Math.random() < 0.6 ? [1, 1, 1] : Math.random() < 0.5 ? [0.8, 0.9, 1] : [1, 0.9, 0.75]);
    }
    const n = kind.length;
    skyVertKind = Int32Array.from(kind);
    skyCol = new Float32Array(n * 3);
    skyStarCols = new Float32Array(SKY_STARS * 3);
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(pos), 3));
    const colAttr = new K.Attr(skyCol, 3);
    skyCol = colAttr.array;                     // the borrowed attribute class copies its array: write into its own
    g.setAttribute('color', colAttr);
    skyMesh = new K.Mesh(g, flatMat(K, { vertexColors: true, side: 2, depthWrite: false, fog: false }));
    skyMesh.frustumCulled = false; skyMesh.renderOrder = -1000; skyMesh.name = 'sc-walk-sky';
    skyMesh.userData.colAttr = colAttr;
    if (SUN_DISC) buildSun(K);
    return true;
  }

  // recolour the dome for the sun's altitude now (throttled); the dome follows the camera
  function updateSky(dt) {
    if (!skyMesh || !skyCol) return;
    skyAcc += dt; if (skyAcc < 0.05) return;
    skyT += skyAcc; skyAcc = 0;
    const alt = sunAltitude();
    const dayness = smoothstep(-3, 9, alt), night = smoothstep(-1, -9, alt), tw = Math.exp(-(((alt + 3) / 7) ** 2));
    const ring = [];
    for (let i = 0; i <= SKY_RINGS; i++) ring.push(skyRGB(-8 + (98 * i) / SKY_RINGS, dayness, tw));
    skyStarInfo.forEach((s, k) => {
      const base = skyRGB(s.el, dayness, tw), lit = night * s.b * (0.7 + 0.3 * Math.sin(skyT * s.tw + s.ph));
      const t = skyStarTint[k];
      for (let c = 0; c < 3; c++) skyStarCols[k * 3 + c] = Math.min(1, base[c] + t[c] * lit);
    });
    for (let v = 0, o = 0; v < skyVertKind.length; v++, o += 3) {
      const r = skyVertKind[v];
      const c = r >= 0 ? ring[r] : null;
      if (c) { skyCol[o] = c[0]; skyCol[o + 1] = c[1]; skyCol[o + 2] = c[2]; }
      else { const k = -r - 1; skyCol[o] = skyStarCols[k * 3]; skyCol[o + 1] = skyStarCols[k * 3 + 1]; skyCol[o + 2] = skyStarCols[k * 3 + 2]; }
    }
    skyMesh.userData.colAttr.needsUpdate = true;
    const hz = skyRGB(0, dayness, tw);
    const K = window.scCore && window.scCore.classes && window.scCore.classes();
    if (K && K.Color) {
      if (appScene) appScene.background = new K.Color().setRGB(hz[0], hz[1], hz[2]);
      if (appScene && appScene.fog && appScene.fog.isFog) appScene.fog.color = new K.Color().setRGB(hz[0], hz[1], hz[2]);
    }
    if (cam) skyMesh.position.copy(cam.position);
    colourSun(alt);
  }
  whenCore((c) => c.onFrame((dt) => { if (walking && SKY_DOME) updateSky(dt); }));

  // ---------- 4. entering / leaving ----------
  let sun = null, sunSaved = null, snowUniforms = [], fogSaved, bgSaved, hud = [], walkFog = null;

  function enter(e, startAt) {
    // Mouse or touch? Decided by what you clicked the button with, not by the device type
    // (laptops with a touchscreen report themselves as "touch" otherwise).
    usingMouse = !(e && (e.pointerType === 'touch' || e.pointerType === 'pen'));
    if (walking) return;
    if (!renderer || !appScene) { alert('De 3D-stad is nog niet geladen.'); return; }
    try { cam = cam || makeCamera(); } catch (e) { alert('Lopen werkt niet in deze versie van de app.'); console.warn('[walk]', e); return; }
    eyeSet = false;
    buildColliders(true);
    if (!boxes.length) { alert('Geen gebouwen gevonden om tussen te lopen.'); return; }
    if (startAt) applyStart(startAt); else startPosition();
    maxTop = boxes.reduce((m, b) => Math.max(m, b[4]), 0); topDown = false;

    sun = null; snowUniforms = [];
    appScene.traverse((o) => {
      if (o.isDirectionalLight && o.castShadow && !sun) sun = o;
      const u = o.material && o.material.uniforms;
      if (u && u.uCenter && u.uBox && u.uSize) snowUniforms.push(u);
    });
    if (sun) {
      const c = sun.shadow.camera;
      sunSaved = { p: sun.position.clone(), t: sun.target.position.clone(), b: [c.left, c.right, c.top, c.bottom], far: c.far };
    }
    // The app's canvas is transparent: the sky is a CSS gradient behind it. Glowing things such as
    // the Christmas-light halos are drawn by *adding* light, which turns black against a transparent
    // background. Seen from above there's always ground behind them; while walking there's sky.
    // So: give the scene a real, opaque sky while walking.
    const Color = findColorClass();
    if (Color) { bgSaved = appScene.background; appScene.background = new Color(SKY); }
    if (FOG && !appScene.fog) {
      // three's Fog class isn't in this build; the renderer only needs these fields.
      if (Color) { fogSaved = appScene.fog; appScene.fog = walkFog = { isFog: true, name: '', color: new Color(SKY), near: 12, far: 55 }; }
    }

    skySun = null;
    appScene.traverse((o) => { if (!skySun && o.isDirectionalLight) skySun = o; });
    if (SKY_DOME && !skyMesh) buildSky();
    if (skyMesh) { if (!skyMesh.parent) appScene.add(skyMesh); skyMesh.visible = true; skyAcc = 1; updateSky(0); }
    for (const m of [sunDisc, sunHalo]) if (m && !m.parent) appScene.add(m);

    hud = [...document.querySelectorAll('.hud, .city-overlay')];
    hud.forEach((h) => { h.dataset.scWalkDisplay = h.style.display; h.style.display = 'none'; });
    keys.clear(); lastT = 0; speed = WALK_SPEED;
    if (WEAPONS[START_WEAPON]) weapon = shown = START_WEAPON; swap = 0;
    walking = true;
    window.dispatchEvent(new CustomEvent('sc:walk', { detail: { walking: true } }));
    showUi(true);
    flash('Druk op I voor alle toetsen', 3000);
    if (usingMouse) lockMouse();
  }

  function leave() {
    if (!walking) return;
    walking = false;
    window.dispatchEvent(new CustomEvent('sc:walk', { detail: { walking: false } }));
    driver = null;
    clearBullets();
    trigger = false; spin = 0; whir(0);
    akAmmo = AK_MAG; akReload = -1; akHeat = 0;
    hadLock = false;
    if (document.pointerLockElement) document.exitPointerLock();
    if (sun && sunSaved) {
      sun.position.copy(sunSaved.p); sun.target.position.copy(sunSaved.t); sun.target.updateMatrixWorld();
      const c = sun.shadow.camera; [c.left, c.right, c.top, c.bottom] = sunSaved.b; c.far = sunSaved.far; c.updateProjectionMatrix();
    }
    if (fogSaved !== undefined || (appScene && appScene.fog && appScene.fog.isFog)) { appScene.fog = fogSaved ?? null; fogSaved = undefined; }
    if (bgSaved !== undefined) { appScene.background = bgSaved; bgSaved = undefined; }
    if (skyMesh) skyMesh.visible = false;
    for (const m of [sunDisc, sunHalo]) if (m) m.visible = false;
    topDown = false;
    hud.forEach((h) => { h.style.display = h.dataset.scWalkDisplay || ''; });
    keys.clear(); stick.x = stick.y = 0;
    showUi(false);
  }

  function findColorClass() {
    let C = null;
    appScene.traverse((o) => { if (!C && o.material && o.material.color && o.material.color.isColor) C = o.material.color.constructor; });
    return C;
  }

  // ---------- 5. input (captured before the app sees it) ----------
  let usingMouse = true;
  let drag = null;   // touch: look by dragging
  let wheelAcc = 0, wheelAt = 0;
  let driver = null;                     // { step(dt, keys, look) → { x, z, eye, yaw, pitch, roll?, cam? } } – see setDriver
  // on-screen UI (section 6)
  let ui = null, flashEl = null, flashTimer = 0, helpOpen = false, driveHelp = null, kills = 0;
  const health = { value: null, max: 100, ouchUntil: 0 };
  let god = false, cheat = '', cheatUndo = null;   // IDDQD: no damage (scWalk.god, sc:god), gold eyes in the status bar
  const extraHelp = [];
  const driverLook = { x: 0, y: 0 };     // mouse movement since the driver's last step
  let walkEye = 0;                       // eye height on foot, kept while driving
  const keyHooks = [];
  function changeSpeed(f) {
    speed = Math.min(8, Math.max(0.1, speed * f));
    flash(`Snelheid ${speed.toFixed(1)}`);
  }
  let hadLock = false;

  // Click once: the mouse pointer is captured and moving the mouse looks around (no button held).
  function lockMouse() {
    const el = renderer.domElement;
    if (!el.requestPointerLock || document.pointerLockElement === el) return;
    const failed = () => flash('Klik in het beeld om met de muis rond te kijken', 2500);
    try {
      let p;
      try { p = el.requestPointerLock({ unadjustedMovement: true }); } catch { p = el.requestPointerLock(); }
      if (p && p.catch) p.catch(() => { try { const q = el.requestPointerLock(); if (q && q.catch) q.catch(failed); } catch { failed(); } });
    } catch { failed(); }
  }

  const onCanvas = (e) => renderer && (e.target === renderer.domElement || document.pointerLockElement === renderer.domElement);

  window.addEventListener('keydown', (e) => {
    if (!walking) return;
    if (!e.repeat && cheatKey(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.code !== 'Escape' && keyHooks.some((fn) => { try { return fn(e.code, e); } catch (err) { console.warn('[walk] key', err); return false; } })) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.code === 'Escape') leave();
    else if (e.code === 'KeyI') { if (!e.repeat) toggleHelp(); }
    else if (driver) keys.add(e.code);                                     // driving: the keys are the car's
    else if (SHOOTING && WEAPON_KEYS[e.code]) { if (!e.repeat) pressSlot(e.code); }
    else if (SHOOTING && e.code === 'KeyQ' && !e.repeat) cycleWeapon(1);
    else if (e.code === 'KeyV' && !e.repeat) setTopDown(!topDown);
    else if (e.code === 'Comma' || e.code === 'Period') changeSpeed(e.code === 'Period' ? SPEED_STEP : 1 / SPEED_STEP);
    else keys.add(e.code);
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  window.addEventListener('keyup', (e) => {
    if (!walking) return;
    keys.delete(e.code);
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  window.addEventListener('blur', () => { keys.clear(); trigger = false; });

  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointerleave', 'pointercancel', 'click', 'dblclick', 'contextmenu', 'wheel']) {
    window.addEventListener(type, (e) => {
      if (!walking || !onCanvas(e)) return;
      if (type === 'pointermove') {
        if (document.pointerLockElement) look(e.movementX, e.movementY);
        else if (drag && e.pointerId === drag.id) { look(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; }
      } else if (type === 'pointerdown') {
        if (e.pointerType === 'mouse') {
          usingMouse = true;
          if (!document.pointerLockElement) lockMouse();
          else if (e.button === 0 && SHOOTING && !driver) pullTrigger();
          else if (e.button === 2 && SHOOTING && !driver) altPlugin(weapon);
        }
        else drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      } else if (type === 'pointerup' || type === 'pointercancel') {
        if (e.pointerType === 'mouse' && (e.button === 0 || type === 'pointercancel')) trigger = false;
        if (drag && e.pointerId === drag.id) drag = null;
      } else if (type === 'wheel') {
        // scroll wheel: next / previous weapon (one step per notch; touchpads send many small steps)
        if (SHOOTING && !driver) {
          wheelAcc += e.deltaMode ? e.deltaY * 40 : e.deltaY;
          const now = performance.now();
          if (Math.abs(wheelAcc) >= 40 && now - wheelAt > 120) { cycleWeapon(wheelAcc > 0 ? 1 : -1); wheelAcc = 0; wheelAt = now; }
          else if (Math.abs(wheelAcc) >= 40) wheelAcc = 0;
        }
      }
      e.preventDefault(); e.stopImmediatePropagation();
    }, { capture: true, passive: false });
  }

  // typing IDDQD toggles god mode; what its I (help) and Q (weapon) did is undone
  function cheatKey(code) {
    const m = /^Key([A-Z])$/.exec(code);
    if (!m) { cheat = ''; return false; }
    if (m[1] === 'I') cheatUndo = { help: helpOpen, weapon };
    cheat = (cheat + m[1]).slice(-5);
    if (cheat !== 'IDDQD') return false;
    cheat = ''; keys.clear();
    if (cheatUndo) {
      if (helpOpen !== cheatUndo.help) toggleHelp(cheatUndo.help);
      if (SHOOTING && !driver && weapon !== cheatUndo.weapon) selectWeapon(cheatUndo.weapon);
    }
    setGod(!god);
    return true;
  }
  function setGod(on) {
    god = !!on;
    flash(god ? 'Onsterfelijk' : 'Weer sterfelijk', 1500);
    window.dispatchEvent(new CustomEvent('sc:god', { detail: { on: god } }));
    updateHud();
  }

  // Esc releases the mouse (the browser does that itself) – and then ends walk mode.
  document.addEventListener('pointerlockchange', () => {
    const locked = renderer && document.pointerLockElement === renderer.domElement;
    if (locked) { hadLock = true; return; }
    if (walking && hadLock) leave();
  });

  // ---------- shooting ----------
  // Aim = the crosshair (centre of the view). The residents script answers who's in the line of
  // fire (window.scResidents); a wall in between stops the shot.
  function wallAt(x, z) {
    if (!grid) return false;
    const i = Math.floor((x - grid.x0) / CELL), j = Math.floor((z - grid.z0) / CELL);
    return i >= 0 && j >= 0 && i < grid.w && j < grid.h && !!grid.cells[j * grid.w + i];
  }
  let lastShot = 0;
  function shoot(kind = 'pistol') {
    if (swap > 0.3 || shown !== kind) return;              // still switching weapons
    if (kind === 'pistol') {
      const now = performance.now();
      if (now - lastShot < FIRE_INTERVAL * 1000) return;
      lastShot = now;
    }
    if (kind === 'ak47') {                                  // a round from the magazine (empty or reloading: nothing)
      if (akReload >= 0 || akAmmo <= 0) return;
      akAmmo--; akLast = performance.now();
    }
    const o = { x: pos.x, y: eye + sink, z: pos.z };
    let ay = yaw, ap = pitch;
    const spread = kind === 'minigun' ? MINIGUN_SPREAD : kind === 'ak47' ? AK_SPREAD[0] + (AK_SPREAD[1] - AK_SPREAD[0]) * Math.min(1, akHeat / 8) : 0;
    if (spread) {                                           // spray: a random point in a small cone
      const r = Math.sqrt(Math.random()) * spread * Math.PI / 180, a = Math.random() * Math.PI * 2;
      ay += Math.cos(a) * r; ap += Math.sin(a) * r;
    }
    const d = { x: -Math.sin(ay) * Math.cos(ap), y: Math.sin(ap), z: -Math.cos(ay) * Math.cos(ap) };
    sound(kind === 'minigun' ? 'mg' : kind === 'ak47' ? 'ak' : 'shot');
    gunFired();
    if (kind === 'ak47') {
      akHeat += 1;
      if (!topDown) pitch = Math.min(1.4, pitch + AK_CLIMB * rnd(0.6, 1.1));   // the muzzle climbs; you pull it down
      yaw += rnd(-0.5, 0.5) * AK_CLIMB;
      ejectCasing();
      updateHud();
    }
    if (ui) { ui.classList.remove('fire'); void ui.offsetWidth; ui.classList.add('fire'); }
    // whoever hears it runs away from you (and the police come)
    if (window.scResidents && typeof window.scResidents.alarm === 'function') window.scResidents.alarm(o.x, o.z, SHOT_PANIC_RADIUS, SHOT_PANIC_SECONDS);
    shotEvent(o, kind);

    // how far the shot gets: the ground, a wall, or the range
    let tEnd = SHOOT_RANGE;
    if (d.y < -1e-6) tEnd = Math.min(tEnd, o.y / -d.y);
    // exact hit on a building's surface (its triangles); the coarse wall grid as a fallback
    const wall = rayBuildings(o, d, tEnd);
    let gridWall = false;
    if (wall) tEnd = wall.t;
    else for (let t = 0; t < tEnd; t += CELL / 2) {
      if (wallAt(o.x + d.x * t, o.z + d.z * t) && o.y + d.y * t < 3) { tEnd = t; gridWall = true; break; }
    }
    const ground = !wall && !gridWall && d.y < -1e-6 && tEnd < SHOOT_RANGE;
    if (ground) tEnd = Math.min(tEnd, Math.max(0, (o.y - 0.04) / -d.y));   // the street, not y = 0 (the effect showed up past the crosshair)
    // a tree or lamp before that? (a little slack: trees on lots also exist as hidden building parts)
    const propHit = DESTRUCTIBLE_PROPS ? hitProp(o, d, tEnd + 0.03) : null;
    if (propHit) tEnd = propHit.t;
    // a car before that?
    const carHit = SHOOT_CARS ? hitCar(o, d, tEnd) : null;
    if (carHit) tEnd = carHit.t;
    // the nearest resident before that
    const res = window.scResidents;
    let target = null;
    if (res && typeof res.hit === 'function') {
      const h = res.hit(o, d, tEnd);
      if (h) { target = h; tEnd = h.t; }
    }
    // or someone from another script (cops) even closer
    const other = hitTargets(o, d, tEnd);
    if (other) { target = null; tEnd = other.t; }
    // the bullet leaves "the gun" a little right of and below your eye, and flies to that point
    const end = { x: o.x + d.x * tEnd, y: o.y + d.y * tEnd, z: o.z + d.z * tEnd };
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const start = muzzleWorld(o) || { x: o.x + rx * 0.025 + d.x * 0.04, y: o.y - 0.02 + d.y * 0.04, z: o.z + rz * 0.025 + d.z * 0.04 };
    fire(start, end, () => {
      if (other) { if (other.h && other.h.cop) bloodMist(end, d); other.target.onHit(other.h, d, kind); }
      else if (target) { bloodMist(end, d); if (target.head && typeof res.behead === 'function' ? res.behead(target.index, d) : res.knockDown(target.index, d, undefined, end)) sound('hit'); }   // end: where it went in (the wound)
      else if (carHit) { impactFx('car', end, d, null); damageCar(carHit.car); }
      else if (propHit) damageProp(propHit.prop, d, end);
      else if (wall || gridWall) { impactFx('wall', end, d, wall && wall.n); if (wall && BULLET_HOLES) addHole(end, wall.n); }
      else if (ground) impactFx('ground', end, d, { x: 0, y: 1, z: 0 });
    });
  }

  // ---------- bullet impacts: chips, sparks, a little dust; blood mist on people ----------
  const CHIPS = { wall: ['#c9c2b6', '#b3ac9f', '#9a9488', '#dcd5c8', '#7f7a72'], ground: ['#6b655d', '#7d766c', '#575249', '#8a8072', '#4a4640'], car: ['#2b2d31', '#3d4046', '#5b5f66', '#c9ccd1'] };
  const SPARKS = ['#fff6c8', '#ffe27a', '#ffc04a', '#ff9a2a'];
  const BLOOD_MIST = ['#8a0b0b', '#a31010', '#6e0808', '#b81818'];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  function impactFx(type, at, d, n) {
    const core = window.scCore;
    if (!core || !core.bits) return;
    if (!n) n = { x: -d.x, y: -d.y, z: -d.z };
    const dn = d.x * n.x + d.y * n.y + d.z * n.z, r = { x: d.x - 2 * dn * n.x, y: d.y - 2 * dn * n.y, z: d.z - 2 * dn * n.z };   // the ricochet
    const x = at.x + n.x * 0.004, y = Math.max(0.042, at.y + n.y * 0.004), z = at.z + n.z * 0.004;
    const sparks = type === 'car' ? 8 : type === 'wall' ? 4 : 1, chips = type === 'car' ? 3 : type === 'wall' ? 8 : 7;
    for (let k = 0; k < sparks; k++) {
      const sp = rnd(1.2, 2.8), vx = r.x * 0.6 + n.x * 0.4 + rnd(-0.45, 0.45), vy = r.y * 0.6 + n.y * 0.4 + rnd(-0.2, 0.5), vz = r.z * 0.6 + n.z * 0.4 + rnd(-0.45, 0.45), l = Math.hypot(vx, vy, vz) || 1;
      core.bits(x, y, z, { glow: true, color: pick(SPARKS), vx: vx / l * sp, vy: vy / l * sp, vz: vz / l * sp, size: 0.0022, streak: 6, life: rnd(0.12, 0.35), g: 2.5, drag: 1.5, hold: 0.2, bounce: 0.5, spin: 0 });
    }
    for (let k = 0; k < chips; k++) {
      const sp = rnd(0.3, 1.1), vx = n.x * rnd(0.5, 1) + r.x * 0.3 + rnd(-0.5, 0.5), vy = n.y * rnd(0.5, 1) + r.y * 0.3 + rnd(0, 0.7), vz = n.z * rnd(0.5, 1) + r.z * 0.3 + rnd(-0.5, 0.5);
      core.bits(x, y, z, { color: pick(CHIPS[type]), vx: vx * sp, vy: vy * sp, vz: vz * sp, size: rnd(0.0018, 0.0045), life: rnd(0.8, 1.8), g: 3, drag: 0.6 });
    }
    if (type !== 'car' && core.smoke) for (let k = 0, m = type === 'ground' ? 2 : 1; k < m; k++) {
      core.smoke('dust', x, y, z, { vx: n.x * 0.12 + rnd(-0.03, 0.03), vy: n.y * 0.12 + 0.03, vz: n.z * 0.12 + rnd(-0.03, 0.03), size: rnd(0.012, 0.02), grow: 3, life: rnd(0.8, 1.4), rise: 0.02, drag: 2.5, alpha: 0.6, wind: 0.5 });
    }
  }
  // a fine red spray where a bullet goes in (most of it out the other side, some back at you); it
  // leaves no stains (the residents' drops and pools do that)
  function bloodMist(at, d) {
    const core = window.scCore;
    if (!core || !core.bits) return;
    const f = core.blood ? core.blood() : 1, n = Math.round(12 * Math.sqrt(f));
    for (let k = 0; k < n; k++) {
      const back = Math.random() < 0.3 ? -0.6 : 1, sp = rnd(0.3, 1.3) * back;
      core.bits(at.x, at.y, at.z, { color: pick(BLOOD_MIST), vx: d.x * sp + rnd(-0.3, 0.3), vy: d.y * sp + rnd(-0.1, 0.4), vz: d.z * sp + rnd(-0.3, 0.3), size: rnd(0.0014, 0.0032), life: rnd(0.4, 1), g: 3, drag: 1.5, hold: 0.5, bounce: 0, spin: 0 });
    }
    if (core.smoke) core.smoke('smoke', at.x + d.x * 0.01, at.y, at.z + d.z * 0.01, { color: '#7a0d0d', vx: d.x * 0.15, vy: 0.02, vz: d.z * 0.15, size: 0.014, grow: 2.5, life: 0.5, rise: 0, drag: 3, alpha: 0.5, wind: 0.2 });
  }

  // ---------- cars ----------
  // The app moves its cars from a list in its traffic simulation, every frame with
  // traffic.cars.forEach(...). That call reveals the list: car objects with x, z, heading,
  // base (normal speed), boost (speed factor), parked (stands still while set) …
  // Car i of that list is the 3D car whose userData.car.index is i.
  // (the core finds that list: scCore.traffic())
  const traffic = () => (window.scCore ? window.scCore.traffic() : null);

  function carObjects() {   // index → 3D car
    const out = new Map();
    appScene.traverse((o) => { const c = o.userData && o.userData.car; if (c && typeof c.index === 'number') out.set(c.index, o); });
    return out;
  }

  // Nearest car along the ray: the car's box in its own coordinates (length along x, body up to ~0.12).
  function hitCar(o, d, maxT) {
    if (!appScene) return null;
    let best = null;
    // parked cars on lots: their box, turned by their heading, bottom at the lot surface (0.03)
    for (const car of parkedCars.values()) {
      const rx = o.x - car.x, rz = o.z - car.z;
      if (rx * rx + rz * rz > maxT * maxT + 1) continue;
      const c = Math.cos(car.heading), s = Math.sin(car.heading);   // world → car: rotate by +heading around y
      const OO = [rx * c - rz * s, o.y, rx * s + rz * c], DD = [d.x * c - d.z * s, d.y, d.x * s + d.z * c];
      const lo = [-0.115, 0.03, -0.06], hi = [0.115, 0.15, 0.06];
      let t0 = 0, t1 = best ? best.t : maxT, ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        if (Math.abs(DD[k]) < 1e-12) { if (OO[k] < lo[k] || OO[k] > hi[k]) ok = false; continue; }
        let a = (lo[k] - OO[k]) / DD[k], b = (hi[k] - OO[k]) / DD[k]; if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) ok = false;
      }
      if (ok && t0 > 0) best = { t: t0, car };
    }
    const trafficCars = traffic();
    if (!trafficCars) return best;
    for (const [i, mesh] of carObjects()) {
      const car = trafficCars[i]; if (!car) continue;
      const inv = mesh.matrixWorld.clone().invert();
      const V = mesh.position.constructor;
      const O = new V(o.x, o.y, o.z).applyMatrix4(inv), D = new V(o.x + d.x, o.y + d.y, o.z + d.z).applyMatrix4(inv).sub(O);
      const lo = [-0.115, 0, -0.06], hi = [0.115, 0.12, 0.06], OO = [O.x, O.y, O.z], DD = [D.x, D.y, D.z];
      let t0 = 0, t1 = best ? best.t : maxT, ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        if (Math.abs(DD[k]) < 1e-12) { if (OO[k] < lo[k] || OO[k] > hi[k]) ok = false; continue; }
        let a = (lo[k] - OO[k]) / DD[k], b = (hi[k] - OO[k]) / DD[k]; if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) ok = false;
      }
      if (ok && t0 > 0) best = { t: t0, car, index: i };
    }
    return best;
  }

  const damage = new Map();   // car object → { hits, fleeUntil, prevBoost, wreck, t0, fireAt, smokeAt, burnUntil }
  // A car on fire (the flamethrower): it stops, whoever drives jumps out burning, flames and black
  // smoke pour out, and after CAR_FIRE_FUSE seconds it explodes (and burns out as a wreck).
  function igniteCar(car) {
    let st = damage.get(car);
    if (!st) damage.set(car, (st = { hits: 0 }));
    if (st.wreck || st.burnUntil) return false;
    st.burnUntil = performance.now() + (CAR_FIRE_FUSE[0] + Math.random() * (CAR_FIRE_FUSE[1] - CAR_FIRE_FUSE[0])) * 1000;
    st.fireAt = st.smokeAt = 0;
    if (!st.fleeUntil) st.prevBoost = car.boost;
    st.fleeUntil = 0;
    car.parked = Infinity; car.speed = 0; car.boost = 1;
    const res = window.scResidents;
    if (!car.isStatic && !car.scAbandoned && res && typeof res.addRunner === 'function') {
      car.scAbandoned = true;                                      // the driver gets out – on fire
      const fx = Math.cos(car.heading), fz = Math.sin(car.heading), side = Math.random() < 0.5 ? 1 : -1;
      setTimeout(() => { const i = res.addRunner(car.x - fz * 0.07 * side, car.z + fx * 0.07 * side, car.x, car.z); if (i >= 0 && res.ignite) res.ignite(i, car.x, car.z); }, 300);
    }
    sound('thud');
    startEffects();
    return true;
  }
  // A bullet: the first CAR_HITS − 1 make it flee (faster for a while); hit CAR_HITS kills it: it
  // stops for good, whoever is inside may jump out and run, and it's decided whether this one can
  // explode (CAR_EXPLOSIVE); one that can goes up with CAR_EXPLODE_CHANCE per bullet from then on.
  function damageCar(car, hits = 1) {
    let st = damage.get(car);
    if (!st) damage.set(car, (st = { hits: 0 }));
    if (st.wreck) return;
    const before = st.hits;
    st.hits += hits;
    if (st.hits >= CAR_HITS) {
      if (before < CAR_HITS) {                                    // dead: stops for good
        st.dead = true; st.boom = car.scExplosive ?? Math.random() < CAR_EXPLOSIVE;
        if (st.fleeUntil) { car.boost = st.prevBoost; st.fleeUntil = 0; }
        car.parked = Infinity; car.speed = 0;
        if (!car.isStatic && !car.scAbandoned && !isPolice(car) && Math.random() < CAR_ABANDON_CHANCE) abandon(car);
        else sound('thud');
        startEffects();
      }
      if (st.boom && Math.random() < CAR_EXPLODE_CHANCE) explode(car, st);
      return;
    }
    if (car.isStatic || car.scAbandoned) return;                // nobody inside: it just takes the hits
    // flee: drive off much faster for a while
    if (!st.fleeUntil) st.prevBoost = car.boost;
    car.boost = CAR_FLEE_BOOST;
    st.fleeUntil = performance.now() + CAR_FLEE_SECONDS * 1000;
    startEffects();
  }

  // caught in a blast: CAR_BLAST_HITS hits; a car that's dead by then catches fire (and explodes after its fuse)
  function blastCar(car) {
    const st = damage.get(car);
    if (st && st.wreck) return;
    damageCar(car, CAR_BLAST_HITS);
    const s2 = damage.get(car);
    if (s2 && !s2.wreck && s2.hits >= CAR_HITS) igniteCar(car);
  }
  function explode(car, st) {
    st.wreck = true; st.t0 = performance.now(); st.fireAt = st.smokeAt = 0;
    car.boost = st.prevBoost; car.parked = Infinity; car.speed = 0;   // stops for good; others drive round it
    sound('boom');
    const x = car.x, z = car.z, y = 0.08;
    carExploded(car, x, z);
    // the blast: close by blown apart, further knocked down, further still running away
    const res = window.scResidents;
    if (res && typeof res.gibAround === 'function') res.gibAround(x, z, CAR_BLAST_GIB_RADIUS, 1.1);
    if (res && typeof res.blast === 'function') {
      const r = res.blast(x, z, CAR_BLAST_KNOCK_RADIUS, CAR_BLAST_PANIC_RADIUS, PANIC_SECONDS, CAR_BLAST_GIB_RADIUS);   // (+ some catch fire)
      if (r && r.down) setTimeout(() => sound('hit'), 250);
    }
    blastEvent(x, z, CAR_BLAST_GIB_RADIUS, CAR_BLAST_KNOCK_RADIUS, CAR_BLAST_PANIC_RADIUS);
    if (DESTRUCTIBLE_PROPS) for (const p of props.values()) {
      if (p.state !== 'up') continue;
      const dx = p.x - x, dz = p.z - z, l = Math.hypot(dx, dz);
      if (l - (p.radius || 0) <= CAR_BLAST_PROP_RADIUS) { p.hits = Math.max(p.hits, hitsOf(p) - 1); damageProp(p, { x: dx / (l || 1), y: 0, z: dz / (l || 1) }, { x: p.x, y: p.y0 + 0.05, z: p.z }); }
    }
    // other cars close by take a hit, a moment later (a row of parked cars can go up one by one)
    const near = [...(traffic() || []), ...parkedCars.values()].filter((c) => c !== car && Math.hypot(c.x - x, c.z - z) <= CAR_BLAST_CAR_RADIUS);
    if (near.length) setTimeout(() => near.forEach((c) => blastCar(c)), 300 + Math.random() * 400);
    // fireball: a big flash, a ball of fire rising, burning bits flying out
    spawn('flash', x, y, z, { size: 0.5, life: 0.3, grow: 2.2 });
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2, up = Math.random(), sp = 0.6 + Math.random() * 1.6;
      spawn('fire', x, y, z, { vx: Math.cos(a) * sp * (1 - up * 0.5), vy: 0.5 + up * 1.8, vz: Math.sin(a) * sp * (1 - up * 0.5), g: 1.6, size: 0.04 + Math.random() * 0.04, life: 0.5 + Math.random() * 0.6 });
    }
    for (let i = 0; i < 14; i++) spawn('fire', x + (Math.random() - 0.5) * 0.2, y + 0.05, z + (Math.random() - 0.5) * 0.2, { vy: 0.6 + Math.random() * 0.5, size: 0.08 + Math.random() * 0.06, grow: 1.6, life: 0.6 + Math.random() * 0.4 });
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.5 + Math.random() * 1.1;
      spawn('debris', x, y, z, { vx: Math.cos(a) * sp, vy: 0.8 + Math.random() * 1.4, vz: Math.sin(a) * sp, g: 3, size: 0.012 + Math.random() * 0.016, life: 2.5 + Math.random(), land: true, spin: true });
    }
    // a thick black cloud boiling up out of the fireball
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.12;
      blackSmoke(x + Math.cos(a) * r, y + 0.05 + Math.random() * 0.25, z + Math.sin(a) * r, { vx: Math.cos(a) * (0.1 + Math.random() * 0.3), rise: 0.35 + Math.random() * 0.5, vy: 0.6 + Math.random() * 0.8, size: 0.08 + Math.random() * 0.08, life: 4 + Math.random() * 4, vz: Math.sin(a) * (0.1 + Math.random() * 0.3) });
    }
    startEffects();
  }
  function carExploded(car, x, z) {
    window.dispatchEvent(new CustomEvent('sc:car-exploded', { detail: { x, z, police: isPolice(car) } }));
    // whoever was still inside
    if (car.isStatic || car.scAbandoned) return;
    const n = CAR_OCCUPANTS[0] + Math.floor(Math.random() * (CAR_OCCUPANTS[1] - CAR_OCCUPANTS[0] + 1));
    for (let i = 0; i < n; i++) window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x, z, cause: 'car', who: 'occupant' } }));
  }
  // the driver stops, jumps out and runs away from you (residents 1.12+); the car stays where it is
  function abandon(car) {
    car.scAbandoned = true;
    car.parked = Infinity; car.speed = 0; car.boost = 1;
    const res = window.scResidents;
    if (res && typeof res.addRunner === 'function') {
      const fx = Math.cos(car.heading), fz = Math.sin(car.heading), dx = pos.x - car.x, dz = pos.z - car.z;
      const side = (-fz * dx + fx * dz) > 0 ? -1 : 1;           // the door away from you
      setTimeout(() => res.addRunner(car.x - fz * 0.07 * side, car.z + fx * 0.07 * side, pos.x, pos.z), 350);
    }
    sound('thud');
  }
  function isPolice(car) {
    const trafficCars = traffic();
    if (!trafficCars || !appScene) return false;
    const i = trafficCars.indexOf(car); if (i < 0) return false;
    const m = carObjects().get(i);
    return !!(m && m.userData.car && m.userData.car.kind === 'police');
  }
  // tells other scripts (cops, …) about an explosion: gib / knock / panic radius
  function blastEvent(x, z, gib, knock, panic, y = 0.08) {
    window.dispatchEvent(new CustomEvent('sc:blast', { detail: { x, y, z, gib, knock, panic } }));
  }

  // ---------- every explosion (sc:blast): debris in all directions, leaves blown off the trees ----------
  // Rockets, exploding cars, the police's cars, meteors, petrol pumps, the black hole's end. All
  // pieces are the core's bits, so a few hundred per blast cost next to nothing.
  const BLAST_DEBRIS = 220;        // pieces for a rocket-sized blast (more for bigger ones, fewer for meteors: they have their own)
  const LEAF_REACH = 1.6;          // × the blast's knock-down radius: trees this close lose leaves…
  const LEAF_MAX = 60;             // …this many from a tree right next to it
  const DEBRIS_COLORS = ['#2a2624', '#3a3532', '#5b5f66', '#6e6a64', '#8d877d', '#4a4640', '#b3ac9f'];
  const EMBER_COLORS = ['#fff3b0', '#ffd24a', '#ff9a2a', '#f0531f'];
  function blastFx(b) {
    const core = window.scCore;
    if (!b || !core || !core.bits || b.source === 'yuletide' || !Number.isFinite(b.x) || !Number.isFinite(b.z)) return;
    const x = b.x, z = b.z, y = Math.max(0.06, Number.isFinite(b.y) ? b.y : 0.08), knock = b.knock || BLAST_KNOCK_RADIUS;
    const big = Math.min(1.6, Math.max(0.5, knock / BLAST_KNOCK_RADIUS * 0.8));
    const n = Math.round(BLAST_DEBRIS * big * (b.source === 'meteor' ? 0.35 : 1));
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, up = rnd(-0.25, 1), side = Math.sqrt(1 - up * up), sp = rnd(0.5, 3) * (0.7 + 0.3 * big);
      const vx = Math.cos(a) * side * sp, vy = (up + 0.25) * sp, vz = Math.sin(a) * side * sp;
      if (k % 5 === 0) core.bits(x, y, z, { glow: true, color: pick(EMBER_COLORS), vx, vy, vz, size: rnd(0.003, 0.006), streak: 2, life: rnd(0.6, 1.8), g: 2.5, drag: 0.5, hold: 0.3, bounce: 0.3 });
      else { const r = Math.random(); core.bits(x, y, z, { color: pick(DEBRIS_COLORS), vx, vy, vz, size: 0.003 + 0.012 * r * r, life: rnd(3, 7), g: 3, drag: 0.25, bounce: 0.35 }); }
    }
    // the trees around it: a cloud of leaves (and a few twigs) blown off, away from the blast;
    // right next to it a tree is blown apart, a little further it may catch fire
    if (!DESTRUCTIBLE_PROPS) return;
    if (b.source !== 'yuletide') {
      const gib = Number.isFinite(b.gib) ? b.gib : 0, burstR = Math.max(0.25, gib * TREE_BURST_REACH), fireR = Math.max(0.5, gib * TREE_FIRE_REACH);
      burstBudget = TREE_BURST_BUDGET;                           // (shared by all the trees one blast bursts)
      for (const p of [...props.values()]) {
        if ((p.kind !== 'tree' && p.kind !== 'itree') || p.state === 'gone') continue;
        const crown = (p.parts || []).find((q) => q.c), cy = crown ? crown.c[1] : p.y0 + 0.1;
        const l3 = Math.hypot(p.x - x, p.z - z, Math.max(0, Math.abs(y - cy) - (crown ? crown.r : 0.05)));
        if (l3 <= burstR) burstTree(p, x, y, z);
        else if (l3 <= fireR && p.state === 'up' && Math.random() < TREE_FIRE_CHANCE) igniteProp(p);
      }
      burstBudget = Infinity;
    }
    const R = Math.max(0.5, knock * LEAF_REACH);
    for (const p of props.values()) {
      if ((p.kind !== 'tree' && p.kind !== 'itree') || p.state === 'down' || p.state === 'gone') continue;
      const dx = p.x - x, dz = p.z - z, l = Math.hypot(dx, dz);
      if (l > R) continue;
      const crowns = (p.parts || []).filter((q) => q.c);
      if (!crowns.length) continue;
      const cy = crowns[0].c[1], l3 = Math.hypot(l, Math.max(0, Math.abs(y - cy) - crowns[0].r));   // a blast high up a tower leaves the trees below alone
      if (l3 > R) continue;
      const near = 1 - l3 / R, ux = dx / (l || 1), uz = dz / (l || 1);
      for (let k = 0, m = Math.round(8 + LEAF_MAX * near * near); k < m; k++) {
        const q = pick(crowns), ca = Math.random() * Math.PI * 2, cr = q.r * Math.cbrt(Math.random()), h = rnd(-0.6, 0.8);
        const px = q.c[0] + Math.cos(ca) * cr, py = q.c[1] + h * q.r, pz = q.c[2] + Math.sin(ca) * cr;
        const sp = (0.3 + 2.4 * near) * rnd(0.4, 1);
        const twig = k % 9 === 0;
        core.bits(px, py, pz, { color: pick(twig ? PALETTE.wood : PALETTE.leaf), vx: ux * sp + rnd(-0.25, 0.25), vy: rnd(0.1, 0.8) * (0.4 + near), vz: uz * sp + rnd(-0.25, 0.25),
          size: twig ? rnd(0.004, 0.008) : rnd(0.004, 0.009), flat: twig ? 1 : 5, flutter: twig ? 0 : 0.8, drag: twig ? 0.6 : 2.2, g: twig ? 3 : 1.2, life: rnd(3, 6), spin: rnd(3, 10) });
      }
    }
  }
  window.addEventListener('sc:blast', (e) => { try { blastFx(e.detail); } catch (err) { if (!blastFx.warned) { blastFx.warned = true; console.warn('[walk] blast effects', err); } } });
  // black smoke: rises (slowing to `rise`), drifts with the wind, grows big and shrinks away as it goes up
  function blackSmoke(x, y, z, o) {
    spawn('blacksmoke', x, y, z, { fade: true, alpha: 0.9, grow: 7, rise: 0.3, drag: 1.2, ...o });
  }

  // Burnt look: darken the car's own instance (multiplies its colours).
  function tintCar(index, f) {
    let batch = null;
    appScene.traverse((o) => { if (!batch && o.isInstancedMesh && Array.isArray(o.userData.cars) && o.userData.cars.includes(index)) batch = o; });
    if (!batch) return;
    const slot = batch.userData.cars.indexOf(index);
    const C = findColor();
    if (!C) return;
    const c = new C(1, 1, 1).lerp(new C('#26211f'), f);
    batch.setColorAt(slot, c);
    batch.instanceColor.needsUpdate = true;
  }
  // Burnt look for a parked car: darken its vertices in the parking lot's mesh (vertex colours).
  function tintParked(car, f) {
    if (!car.verts) {
      car.verts = [];
      const c = Math.cos(car.heading), s = Math.sin(car.heading);
      appScene.traverse((m) => {
        if (!m.isMesh || m.isInstancedMesh || !m.geometry) return;
        const g = m.geometry, pos = g.attributes.position, col = g.attributes.color;
        if (!pos || !col) return;
        m.updateWorldMatrix(true, false);
        const e = m.matrixWorld.elements, idx = [];
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const wx = e[0] * x + e[4] * y + e[8] * z + e[12] - car.x, wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14] - car.z;
          const lx = wx * c - wz * s, lz = wx * s + wz * c;
          if (Math.abs(lx) < 0.12 && Math.abs(lz) < 0.065 && wy > 0.031 && wy < 0.17) idx.push(i);
        }
        if (idx.length) car.verts.push({ col, idx, orig: idx.map((i) => [col.getX(i), col.getY(i), col.getZ(i)]) });
      });
    }
    const k = 1 - 0.85 * f;
    for (const v of car.verts) {
      v.idx.forEach((i, n) => v.col.setXYZ(i, v.orig[n][0] * k + 0.02 * f, v.orig[n][1] * k + 0.015 * f, v.orig[n][2] * k + 0.012 * f));
      v.col.needsUpdate = true;
    }
  }

  let ColorClass = null;
  function findColor() {
    if (ColorClass) return ColorClass;
    appScene.traverse((o) => { if (!ColorClass && o.material && !Array.isArray(o.material) && o.material.color && o.material.color.isColor) ColorClass = o.material.color.constructor; });
    return ColorClass;
  }

  // ---------- fire and debris (small cubes; they shrink instead of fading) ----------
  // Smoke and dust (kinds 'smoke', 'blacksmoke', 'dust', and every puff with o.fade) go to the
  // core's solid puffs (scCore.smoke: one InstancedMesh per kind); the cubes are the fallback when
  // the core is older than 1.3.
  const particles = [];
  let cubeGeo = null; const partMats = {};
  const PALETTE = { spark: ['#fff3b0', '#ffd24a'], leaf: ['#7cbf3a', '#a6d84a', '#5e9d2e'], wood: ['#8a5a3b', '#a8754f', '#6e4529'], glass: ['#f3e3a6', '#ffffff', '#dfe8ee'], flash: ['#fff6c8'], fire: ['#fff3b0', '#ffd24a', '#ff9a2a', '#f0531f'], smoke: ['#3b3b3e', '#55565a', '#6e6f74'], debris: ['#2a2624', '#3a3532', '#5b5f66'],
    blacksmoke: ['#141416', '#1c1c1f', '#252528', '#2e2e31'], dust: ['#a89c8a', '#b9ad9b', '#9a8f80', '#c4b8a6', '#8f857a'] };
  const SMOKE_KINDS = new Set(['smoke', 'blacksmoke', 'dust']);
  function smokePuff(kind, x, y, z, o) {
    const core = window.scCore;
    if (!core || !core.smoke) return false;
    if (o.fade) return core.smoke(SMOKE_KINDS.has(kind) ? kind : 'smoke', x, y, z, o);
    // a plain smoke puff (rockets, car parts): rises at its own speed, grows, shrinks away
    return core.smoke('smoke', x, y, z, { vx: o.vx, vy: o.vy, vz: o.vz, rise: o.vy || 0.1, drag: 0.6, size: o.size, grow: o.grow || 1, life: o.life, color: o.color, alpha: 0.8 });
  }
  // Sparks, leaves, wood, glass and debris go to the core's bits (core 1.13: one InstancedMesh for
  // all of them, nothing per piece); fire and flashes (they grow) stay cubes.
  const BIT_KINDS = { spark: { glow: true, streak: 4, hold: 0.3 }, leaf: { flat: 5, flutter: 0.8, drag: 2.5 }, wood: {}, glass: { hold: 0.5 }, debris: {} };
  function bitPiece(kind, x, y, z, o) {
    const core = window.scCore, k = BIT_KINDS[kind];
    if (!k || !core || !core.bits) return false;
    const pal = PALETTE[kind];
    return core.bits(x, y, z, { vx: o.vx, vy: o.vy, vz: o.vz, g: o.g || 0, size: o.size, life: o.life, color: o.color || pal[Math.floor(Math.random() * pal.length)],
      glow: k.glow, streak: k.streak, flat: k.flat, flutter: k.flutter, drag: k.drag ?? 0.3, hold: k.hold ?? 0.8, spin: o.spin ? rnd(4, 12) : 0, bounce: o.land ? 0.3 : 0.15 });
  }
  function spawn(kind, x, y, z, o) {
    if ((o.fade || SMOKE_KINDS.has(kind)) && smokePuff(kind, x, y, z, o)) return;
    if (BIT_KINDS[kind] && bitPiece(kind, x, y, z, o)) return;
    if (!bulletParts()) return;
    if (!cubeGeo) {
      const P = [], N = [], h = 0.5;
      const quad = (a, b, c, e, n) => { for (const v of [a, b, c, a, c, e]) { P.push(...v); N.push(...n); } };
      quad([-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h], [0, 0, 1]); quad([h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h], [0, 0, -1]);
      quad([h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h], [1, 0, 0]); quad([-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h], [-1, 0, 0]);
      quad([-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h], [0, 1, 0]); quad([-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h], [0, -1, 0]);
      cubeGeo = new Geometry();
      cubeGeo.setAttribute('position', new Attr(new Float32Array(P), 3));
      cubeGeo.setAttribute('normal', new Attr(new Float32Array(N), 3));
    }
    const col = o.color || PALETTE[kind][Math.floor(Math.random() * PALETTE[kind].length)];
    const mat = partMats[col] || (partMats[col] = new FlatMaterial({ color: col }));
    const m = new MeshClass(cubeGeo, mat);
    m.position.set(x, y, z);
    m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    m.scale.setScalar(o.size);
    m.frustumCulled = false;
    appScene.add(m);
    particles.push({ m, kind, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, g: o.g || 0, size: o.size, grow: o.grow || (o.fade ? 3 : 1), life: o.life, age: 0, land: o.land, spin: o.spin });
  }

  // compiled at load, not at the first shot (core 1.16): bullets, holes and the fire cubes (one
  // unlit material, one shader)
  whenCore((c) => c.warm && c.warm(() => (appScene && bulletParts() ? [new MeshClass(bulletGeo, bulletMat)] : null)));

  let effectsOn = false, lastFx = 0;
  function startEffects() { if (!effectsOn) { effectsOn = true; lastFx = 0; requestAnimationFrame(effects); } }
  function effects(t) {
    const dt = Math.min(0.1, lastFx ? (t - lastFx) / 1000 : 0); lastFx = t;
    const now = performance.now();
    let busy = particles.length > 0;
    if (burningTrees.size && stepTrees(dt)) busy = true;
    const trafficCars = traffic(), index = trafficCars ? new Map(trafficCars.map((c, i) => [c, i])) : new Map();
    for (const [car, st] of damage) {
      if (!st.wreck && st.burnUntil) {
        // on fire, not exploded yet: flames out of the bonnet, black smoke, then the blast
        busy = true;
        car.parked = Infinity; car.speed = 0;
        if (now >= st.burnUntil) { explode(car, st); continue; }
        if (dt > 0) {
          const c = Math.cos(-car.heading), s = Math.sin(-car.heading);
          const at = () => { const lx = (Math.random() - 0.3) * 0.16, lz = (Math.random() - 0.5) * 0.08; return [car.x + lx * c + lz * s, car.z - lx * s + lz * c]; };
          st.fireAt -= dt; st.smokeAt -= dt;
          while (st.fireAt <= 0) { st.fireAt += 0.06; const [x, z] = at(); spawn('fire', x, 0.1 + Math.random() * 0.03, z, { vy: 0.2 + Math.random() * 0.25, vx: (Math.random() - 0.5) * 0.06, vz: (Math.random() - 0.5) * 0.06, size: 0.02 + Math.random() * 0.025, life: 0.4 + Math.random() * 0.4 }); }
          while (st.smokeAt <= 0) { st.smokeAt += 0.14; const [x, z] = at(); blackSmoke(x, 0.13, z, { vy: 0.3 + Math.random() * 0.2, rise: 0.35 + Math.random() * 0.2, vx: (Math.random() - 0.5) * 0.06, vz: (Math.random() - 0.5) * 0.06, size: 0.04 + Math.random() * 0.03, life: 3 + Math.random() * 1.5, alpha: 0.7 }); }
        }
        continue;
      }
      if (!st.wreck) {
        if (st.fleeUntil && now > st.fleeUntil) {             // calmed down
          if (car.boost === CAR_FLEE_BOOST) car.boost = st.prevBoost;
          st.fleeUntil = 0;
        }
        if (st.fleeUntil) busy = true;
        // dead (CAR_HITS): grey steam from under the bonnet for a while; held where it stopped
        if (st.dead) {
          if (!st.deadAt) st.deadAt = now;
          car.parked = Infinity; car.speed = 0;
          if (now - st.deadAt < 20000 && dt > 0) {
            busy = true;
            st.smokeAt = (st.smokeAt || 0) - dt;
            const fx = Math.cos(car.heading), fz = Math.sin(car.heading);
            while (st.smokeAt <= 0) { st.smokeAt += 0.25; spawn('smoke', car.x + fx * 0.08, 0.1, car.z + fz * 0.08, { fade: true, color: '#cfcfcf', vx: (Math.random() - 0.5) * 0.05, vy: 0.15, vz: (Math.random() - 0.5) * 0.05, rise: 0.15, size: 0.03, grow: 2.5, life: 2 + Math.random(), alpha: 0.5 }); }
          }
        }
        continue;
      }
      busy = true;
      car.parked = Infinity; car.speed = 0;
      const i = index.get(car);
      const age = (now - st.t0) / 1000;
      // darken while it burns; afterwards only re-check once a second (the app may rebuild its car batches)
      if (i !== undefined && (age < 3 || now - (st.tintedAt || 0) > 1000)) { tintCar(i, Math.min(1, age / 2.5)); st.tintedAt = now; }
      if (car.isStatic && age < 3) tintParked(car, Math.min(1, age / 2.5));
      const heat = Math.max(0, 1 - age / CAR_BURN_SECONDS);   // fire dies down
      if (heat > 0 && dt > 0) {
        const c = Math.cos(-car.heading), s = Math.sin(-car.heading);
        const at = () => { const lx = (Math.random() - 0.5) * 0.18, lz = (Math.random() - 0.5) * 0.08; return [car.x + lx * c + lz * s, car.z - lx * s + lz * c]; };
        st.fireAt -= dt; st.smokeAt -= dt;
        while (st.fireAt <= 0) {
          st.fireAt += 0.05 / heat;
          const [x, z] = at();
          spawn('fire', x, 0.1 + Math.random() * 0.03, z, { vy: 0.2 + Math.random() * 0.25, vx: (Math.random() - 0.5) * 0.06, vz: (Math.random() - 0.5) * 0.06, size: (0.025 + Math.random() * 0.025) * (0.5 + heat / 2), life: 0.5 + Math.random() * 0.5 });
        }
        while (st.smokeAt <= 0) {
          const [x, z] = at();
          if (BLACK_SMOKE > 0) {
            // a column of black smoke: puffs rise at about `rise`, so their life sets the height
            st.smokeAt += 0.09 / (heat * BLACK_SMOKE);
            const rise = 0.35 + Math.random() * 0.2, life = SMOKE_HEIGHT / rise * (0.7 + Math.random() * 0.4) * (0.4 + 0.6 * heat);
            blackSmoke(x, 0.13, z, { vy: 0.3 + Math.random() * 0.2, rise, vx: (Math.random() - 0.5) * 0.06, vz: (Math.random() - 0.5) * 0.06, size: (0.04 + Math.random() * 0.03) * (0.6 + 0.4 * heat), life, alpha: 0.85 * (0.5 + 0.5 * heat) });
          } else {
            st.smokeAt += 0.16 / heat;
            spawn('smoke', x, 0.14, z, { vy: 0.12 + Math.random() * 0.12, vx: 0.03 + (Math.random() - 0.5) * 0.05, vz: (Math.random() - 0.5) * 0.05, size: 0.035, grow: 3, life: 3 + Math.random() * 1.5 });
          }
        }
      }
    }
    for (let k = particles.length - 1; k >= 0; k--) {
      const p = particles[k];
      p.age += dt;
      const f = p.age / p.life;
      if (f >= 1) { p.m.removeFromParent(); particles.splice(k, 1); continue; }
      p.vy -= p.g * dt;
      p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt;
      if (p.land && p.m.position.y < 0.045) { p.m.position.y = 0.045; p.vx *= 0.5; p.vz *= 0.5; p.vy = Math.abs(p.vy) * 0.25; }
      if (p.spin) { p.m.rotation.x += dt * 6; p.m.rotation.y += dt * 4; }
      const grown = p.size * (1 + (p.grow - 1) * f);
      const fade = p.kind === 'debris' ? (f < 0.8 ? 1 : (1 - f) / 0.2) : 1 - f * f;
      p.m.scale.setScalar(Math.max(1e-4, grown * fade));
    }
    if (busy) requestAnimationFrame(effects); else effectsOn = false;
  }

  // ---------- bullets ----------
  const bullets = [];
  let bulletGeo = null, bulletMat = null, MeshClass = null, FlatMaterial = null, Geometry = null, Attr = null;
  function bulletParts() {
    if (bulletGeo) return true;
    let mesh = null, basic = null, lambert = null;
    appScene.traverse((o) => {
      if (!mesh && o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.geometry && o.geometry.attributes.position) mesh = o;
      const m = o.material;
      if (m && !Array.isArray(m)) { if (!basic && m.isMeshBasicMaterial) basic = m; if (!lambert && m.isMeshLambertMaterial) lambert = m; }
    });
    if (!mesh || !(basic || lambert)) return false;
    MeshClass = mesh.constructor;
    let proto = Object.getPrototypeOf(mesh.geometry);
    while (proto && !Object.prototype.hasOwnProperty.call(proto, 'translate')) proto = Object.getPrototypeOf(proto);
    Geometry = proto.constructor; Attr = mesh.geometry.attributes.position.constructor;
    FlatMaterial = (basic || lambert).constructor;
    // a small grey slug, stretched along its flight direction (+z) so it reads as a fast streak
    const w = BULLET_SIZE / 2, l = BULLET_LENGTH / 2, P = [], N = [];
    const quad = (a, b, c, e, n) => { for (const v of [a, b, c, a, c, e]) { P.push(...v); N.push(...n); } };
    quad([-w, -w, l], [w, -w, l], [w, w, l], [-w, w, l], [0, 0, 1]);
    quad([w, -w, -l], [-w, -w, -l], [-w, w, -l], [w, w, -l], [0, 0, -1]);
    quad([w, -w, l], [w, -w, -l], [w, w, -l], [w, w, l], [1, 0, 0]);
    quad([-w, -w, -l], [-w, -w, l], [-w, w, l], [-w, w, -l], [-1, 0, 0]);
    quad([-w, w, l], [w, w, l], [w, w, -l], [-w, w, -l], [0, 1, 0]);
    quad([-w, -w, -l], [w, -w, -l], [w, -w, l], [-w, -w, l], [0, -1, 0]);
    bulletGeo = new Geometry();
    bulletGeo.setAttribute('position', new Attr(new Float32Array(P), 3));
    bulletGeo.setAttribute('normal', new Attr(new Float32Array(N), 3));
    bulletMat = new (basic || lambert).constructor({ color: '#8d9299' });
    return true;
  }

  // Nearest building surface along the ray: { t, n } (n = surface normal facing the shooter).
  // Möller–Trumbore against the triangles of every building part whose box the ray crosses.
  // Buildings in chunks (buildings script) are tested against their chunks that still stand, so
  // shots go through the holes and hit what's inside.
  function rayBuildings(o, d, maxT) {
    if (!appScene) return null;
    let best = null;
    const B = window.scBuildings, chunked = B && B.ray && B.covers ? (g) => B.covers(g.userData.projectId) : () => false;
    eachMesh(buildingGroups().filter((g) => !chunked(g)), (mesh, mw) => {
      const g = mesh.geometry, pos = g.attributes.position, idx = g.index, e = mw.elements;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      const tx = (x, y, z, out) => { out[0] = e[0] * x + e[4] * y + e[8] * z + e[12]; out[1] = e[1] * x + e[5] * y + e[9] * z + e[13]; out[2] = e[2] * x + e[6] * y + e[10] * z + e[14]; };
      // world box of this part, and whether the ray passes through it
      const c = [0, 0, 0], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < 8; i++) {
        tx(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z, c);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], c[k]); hi[k] = Math.max(hi[k], c[k]); }
      }
      const O = [o.x, o.y, o.z], D = [d.x, d.y, d.z];
      let t0 = 0, t1 = best ? best.t : maxT;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(D[k]) < 1e-12) { if (O[k] < lo[k] || O[k] > hi[k]) return; continue; }
        let a = (lo[k] - O[k]) / D[k], b = (hi[k] - O[k]) / D[k]; if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return;
      }
      const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i += 3) {
        const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
        tx(pos.getX(ia), pos.getY(ia), pos.getZ(ia), A); tx(pos.getX(ib), pos.getY(ib), pos.getZ(ib), B); tx(pos.getX(ic), pos.getY(ic), pos.getZ(ic), C);
        const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2], e2x = C[0] - A[0], e2y = C[1] - A[1], e2z = C[2] - A[2];
        const px = d.y * e2z - d.z * e2y, py = d.z * e2x - d.x * e2z, pz = d.x * e2y - d.y * e2x;
        const det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det, sx = o.x - A[0], sy = o.y - A[1], sz = o.z - A[2];
        const u = (sx * px + sy * py + sz * pz) * inv; if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (d.x * qx + d.y * qy + d.z * qz) * inv; if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t <= 1e-4 || t >= (best ? best.t : maxT)) continue;
        let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        if (nx * d.x + ny * d.y + nz * d.z > 0) { nx = -nx; ny = -ny; nz = -nz; }   // face the shooter
        best = { t, n: { x: nx, y: ny, z: nz } };
      }
    });
    if (B && B.ray) { const h = B.ray(o, d, best ? best.t : maxT); if (h) best = { t: h.t, n: h.n }; }
    return best;
  }

  // ---------- bullet holes ----------
  const holes = [];
  let holeGeo = null, holeMat = null;
  function addHole(p, n) {
    if (!bulletParts()) return;
    if (!holeGeo) {
      // a small dark disc (8 segments) facing +z
      const r = HOLE_SIZE / 2, P = [], N = [];
      for (let i = 0; i < 8; i++) {
        const a0 = (i / 8) * Math.PI * 2, a1 = ((i + 1) / 8) * Math.PI * 2;
        P.push(0, 0, 0, r * Math.cos(a0), r * Math.sin(a0), 0, r * Math.cos(a1), r * Math.sin(a1), 0);
        N.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
      }
      holeGeo = new Geometry();
      holeGeo.setAttribute('position', new Attr(new Float32Array(P), 3));
      holeGeo.setAttribute('normal', new Attr(new Float32Array(N), 3));
      holeMat = new FlatMaterial({ color: '#2a2b2f', polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    }
    const m = new MeshClass(holeGeo, holeMat);
    m.position.set(p.x + n.x * 0.0015, p.y + n.y * 0.0015, p.z + n.z * 0.0015);
    m.lookAt(p.x + n.x, p.y + n.y, p.z + n.z);
    m.rotateZ(Math.random() * Math.PI);                 // not every octagon the same way up
    appScene.add(m);
    holes.push(m);
    while (holes.length > MAX_HOLES) holes.shift().removeFromParent();
  }

  function fire(start, end, onArrive) {
    const len = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
    if (!bulletParts() || len < 0.01) { onArrive(); return; }
    const mesh = new MeshClass(bulletGeo, bulletMat);
    mesh.position.set(start.x, start.y, start.z);
    mesh.lookAt(end.x, end.y, end.z);
    mesh.frustumCulled = false;
    const b = { mesh, start, dir: { x: (end.x - start.x) / len, y: (end.y - start.y) / len, z: (end.z - start.z) / len }, len, t: 0, onArrive };
    placeBullet(b);                  // before its first frame: weapons fire after stepBullets, so it is drawn once before it moves
    appScene.add(mesh);
    bullets.push(b);
  }

  // Puts a bullet at its point along the flight, with the same thin look at any distance: the box is
  // 0.14 m wide, so flying straight away from you it was a big grey square for the first tens of
  // metres. It is scaled with its distance so it always looks BULLET_APPARENT wide (about 2 px), and
  // only drawn once it is BULLET_MIN_DIST away.
  function placeBullet(b) {
    const p = b.mesh.position;
    p.set(b.start.x + b.dir.x * b.t, b.start.y + b.dir.y * b.t, b.start.z + b.dir.z * b.t);
    const dist = Math.hypot(p.x - pos.x, p.y - eye - sink, p.z - pos.z);
    const k = Math.max(dist, 1e-3) * BULLET_APPARENT / BULLET_SIZE;
    b.mesh.scale.set(k, k, 1);
    b.mesh.visible = dist >= BULLET_MIN_DIST;
  }

  function stepBullets(dt) {
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      if (!b) continue;                                            // (an arrival before this one cleared the list)
      b.t = Math.min(b.len, b.t + BULLET_SPEED * dt);
      placeBullet(b);
      if (b.t >= b.len) { b.mesh.removeFromParent(); bullets.splice(i, 1); b.onArrive(); }
    }
  }
  function clearBullets() {
    for (const b of bullets) b.mesh.removeFromParent();
    bullets.length = 0;
  }


  // ---------- weapons in view ----------
  // Drawn after the city in its own little scene with its own camera, on a cleared depth buffer,
  // like in shooters: they never stick into walls and always have the same size. No lights: the
  // shading is baked into the vertex colours, so only Mesh + a flat material are needed.
  // Model units: the pistol is 0.2 long; muzzles point towards -z.
  const gunMotion = { dt: 0, moved: 0, lookX: 0, lookY: 0 };
  let gun = null, gunFailed = false;
  const WEAPONS = {
    // at: where it sits in front of the eye; aim: the barrel points at the crosshair this far ahead
    // (any distance lands on the crosshair; nearer = turned more, so you see more of its side);
    // roll: slight tilt around the barrel; muzzle: muzzle position on the model
    none: { name: 'Geen wapen', none: true },   // empty hands: nothing drawn, clicking does nothing
    pistol: { name: 'Pistool', at: [0.12, -0.115, -0.29], aim: 1.0, roll: -0.04, muzzle: [0, 0.019, -0.21], kick: 1 },
    minigun: { name: 'Minigun', at: [0.15, -0.14, -0.36], aim: 0.9, roll: -0.05, muzzle: [0, 0, -0.45], kick: 0.25 },
    ak47: { name: 'AK-47', at: [0.11, -0.122, -0.29], aim: 2.5, roll: -0.04, muzzle: [0, 0.001, -0.53], kick: 0.55 },
  };
  const slotOf = (code) => (/^Digit[1-9]$/.test(code) ? Number(code.slice(5)) : 0);
  // key → the ids in its group, in order (only the ones that exist count: slotIds)
  const WEAPON_KEYS = { Digit0: ['none'], Backquote: ['none'] };
  for (const [code, ids] of Object.entries(WEAPON_SLOTS)) WEAPON_KEYS[code] = [...ids];
  const slotIds = (code) => (WEAPON_KEYS[code] || []).filter((id) => WEAPONS[id]);
  const slotCodeOf = (id) => Object.keys(WEAPON_KEYS).find((c) => slotOf(c) && WEAPON_KEYS[c].includes(id)) || null;
  // every weapon in scroll order: empty hands, then slot 1 … 9 (each group in its order), then the rest
  function weaponOrder() {
    const ids = ['none'];
    for (let n = 1; n <= 9; n++) for (const id of slotIds('Digit' + n)) if (!ids.includes(id)) ids.push(id);
    for (const id of Object.keys(WEAPONS)) if (!ids.includes(id)) ids.push(id);
    return ids;
  }
  let weapon = START_WEAPON, shown = START_WEAPON, swap = 0;    // swap: 0 = up and ready … 1 = lowered out of view
  let trigger = false, spin = 0, spinAngle = 0, fireAcc = 0;
  // AK-47: rounds left, reload clock (-1 = not reloading), shots owed while held, heat (spread grows in a burst)
  let akAmmo = AK_MAG, akReload = -1, akAcc = 0, akLast = 0, akHeat = 0, akPin = null;   // akPin: a test holds the reload there

  // Yaw and pitch that make the barrel's axis (through the muzzle, along -z) pass through the point
  // (0, 0, -aim) straight ahead, which is drawn at the crosshair. A few rounds of refining, as the
  // muzzle's height above the gun's origin turns with it.
  function aimTurn(W) {
    if (W.turn) return W.turn;
    let yaw = 0, pitch = 0;
    for (let k = 0; k < 6; k++) {
      const h = W.muzzle[1];   // barrel axis offset above the origin; rotate (0, h, 0) by pitch then yaw
      const oy = h * Math.cos(pitch), oz0 = h * Math.sin(pitch);
      const ox = oz0 * Math.sin(yaw), oz = oz0 * Math.cos(yaw);
      const dx = 0 - (W.at[0] + ox), dy = 0 - (W.at[1] + oy), dz = -W.aim - (W.at[2] + oz);
      const l = Math.hypot(dx, dy, dz);
      yaw = Math.atan2(-dx / l, -dz / l); pitch = Math.asin(dy / l);
    }
    return (W.turn = [pitch, yaw, W.roll]);
  }

  // ---- weapons from other scripts ----
  // window.scWalkWeapons.push({ id, name, key: 'Digit3', at, aim, roll, muzzle, kick, interval,
  //   auto, quiet, build(tools) → { root, flash? }, fire({ o, d, start }), alt({ o, d }), label() })
  //   – see the rocket launcher script.
  //   auto: true → fire() is called every `interval` seconds while the button is held (flamethrower).
  //   quiet: true → firing is no shot: nobody hears it (no panic, no sc:shot for the police).
  //   alt → called on a right click while the weapon is in your hands (the C4's detonator).
  //   label() → a short text after the weapon's name in the status bar (scWalk.hud() redraws it).
  //   key: only used when WEAPON_SLOTS doesn't list the id.
  function addWeapon(def) {
    if (!def || !def.id || WEAPONS[def.id]) return;
    WEAPONS[def.id] = { name: def.name || def.id, at: def.at || [0.13, -0.13, -0.32], aim: def.aim || 1, roll: def.roll || 0,
      muzzle: def.muzzle || [0, 0, -0.3], kick: def.kick ?? 1, plugin: def };
    if (def.key && !slotCodeOf(def.id)) (WEAPON_KEYS[def.key] = WEAPON_KEYS[def.key] || []).push(def.id);
    gun = null;                                                   // build the models again, with this one
    updateHud();
  }
  const aimDir = () => ({ x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) });
  const pluginShot = {};
  function firePlugin(id) {
    const W = WEAPONS[id], def = W.plugin;
    if (swap > 0.3 || shown !== id) return;
    const now = performance.now();
    if (now - (pluginShot[id] || 0) < (def.interval || 0.5) * 1000) return;
    pluginShot[id] = now;
    const o = { x: pos.x, y: eye + sink, z: pos.z };
    const d = aimDir();
    gunFired();
    if (!def.quiet) {
      if (window.scResidents && typeof window.scResidents.alarm === 'function') window.scResidents.alarm(o.x, o.z, SHOT_PANIC_RADIUS, SHOT_PANIC_SECONDS);
      shotEvent(o, id);
    }
    try { def.fire({ o, d, start: muzzleWorld(o) || { x: o.x + d.x * 0.05, y: o.y - 0.02 + d.y * 0.05, z: o.z + d.z * 0.05 } }); } catch (e) { console.warn('[walk] weapon', id, e); }
  }
  function altPlugin(id) {
    const W = WEAPONS[id], def = W && W.plugin;
    if (!def || typeof def.alt !== 'function' || swap > 0.3 || shown !== id) return;
    try { def.alt({ o: { x: pos.x, y: eye + sink, z: pos.z }, d: aimDir() }); } catch (e) { console.warn('[walk] weapon', id, e); }
  }
  // the left button goes down (or a test pulls the trigger)
  function pullTrigger() {
    trigger = true;
    if (WEAPONS[weapon].plugin) firePlugin(weapon);
    else if (weapon === 'pistol') shoot('pistol');
    else if (weapon === 'ak47' && performance.now() - akLast >= 1000 / AK_RATE) { akAcc = 0; shoot('ak47'); }
  }
  function shotEvent(o, weapon) { window.dispatchEvent(new CustomEvent('sc:shot', { detail: { x: o.x, y: o.y, z: o.z, weapon } })); }
  // Other scripts can add things you can shoot: { hit(o, d, maxT) → { t, … } | null, onHit(h, d, weapon) }.
  const targets = [];
  function hitTargets(o, d, maxT) {
    let best = null;
    for (const tg of targets) {
      let h = null;
      try { h = tg.hit(o, d, best ? best.t : maxT); } catch (e) { console.warn('[walk] target', e); }
      if (h && h.t > 0 && h.t < (best ? best.t : maxT)) best = { t: h.t, h, target: tg };
    }
    return best;
  }
  // what other scripts may use
  window.scWalk = {
    get player() { return { x: pos.x, y: eye + sink, z: pos.z, yaw, pitch }; },
    // test: the sun's altitude in degrees for the sky (null: the app's sun again)
    skyAltitude(deg) { skyOverride = deg == null ? null : Number(deg); skyAcc = 1; },
    // top-down flight on/off (like V) and your height in tiles (1 tile ≈ 20 m)
    get topDown() { return topDown; },
    set topDown(on) { setTopDown(on); },
    get height() { return eye; },
    set height(h) { eye = Math.max(0.03, Math.min(MAX_EYE, Number(h) || eye)); },
    leave: () => leave(),
    moveTo(x, z) { pos.x = x; pos.z = z; },
    lookAt(x, y, z) { const dx = x - pos.x, dz = z - pos.z; yaw = Math.atan2(-dx, -dz); pitch = Math.atan2(y - eye - sink, Math.hypot(dx, dz)); },
    blocked: (x, z) => blocked(x, z),
    // radar blips: fn() → [{ x, z, kind: 'cop' | 'enemy' (red) | 'car' (blue) }], called 20× a second while walking
    addRadar(fn) { if (typeof fn === 'function' && !radarSources.includes(fn)) radarSources.push(fn); },
    addTarget(t) { if (t && typeof t.hit === 'function' && typeof t.onHit === 'function') targets.push(t); },
    hitTargets: (o, d, max) => hitTargets(o, d, max),
    tracer: (start, end, onArrive) => fire(start, end, onArrive || (() => {})),
    blackSmoke: (x, y, z, o) => blackSmoke(x, y, z, o || {}),
    blastEvent: (x, z, gib, knock, panic, y) => blastEvent(x, z, gib, knock, panic, y),
    get walking() { return walking; },
    // god mode (IDDQD): scripts that hurt you skip it; sc:god { on } when it changes
    get god() { return god; },
    set god(on) { if (!!on !== god) setGod(on); },
    get weapon() { return weapon; },                               // the selected weapon's id ('none', 'pistol', 'minigun', 'rocket', …)
    // weapon slots (WEAPON_SLOTS) and tests: select an id, press a number key's slot ('Digit2'), scroll a step
    selectWeapon: (id) => selectWeapon(id),
    pressSlot: (code) => pressSlot(code),
    cycleWeapon: (step) => cycleWeapon(step || 1),
    weaponOrder: () => weaponOrder(),
    // the AK-47's magazine; trigger(true / false) is the left button held / let go, alt() a right click
    get ak() { return { ammo: akAmmo, mag: AK_MAG, reloading: akReload >= 0 }; },
    // test: reload now; reloadAk(share) holds the reload at that share of it (to look at a pose), reloadAk(-1) lets go (full magazine)
    reloadAk(share) {
      if (share != null && share < 0) { akPin = null; akReload = -1; akAmmo = AK_MAG; updateHud(); return true; }
      if (weapon !== 'ak47') return false;
      akPin = share == null ? null : Math.min(1, Number(share)); akReload = akPin == null ? 0 : akPin * AK_RELOAD; akAmmo = 0; updateHud(); return true;
    },
    trigger(on) { if (!walking || driver) return; if (on) pullTrigger(); else trigger = false; },
    alt: () => altPlugin(weapon),
    hud: () => updateHud(),                                        // redraw the status bar (a weapon's label() changed)
    // another script moves you and the camera (a car); null gives control back. While set, the
    // weapon is put away, WASD and the mouse go to driver.step(dt, keysHeld, mouseMovement).
    setDriver(d) {
      d = d && typeof d.step === 'function' ? d : null;
      if (d && !driver) walkEye = eye; else if (!d && driver && walkEye) { eye = walkEye; pitch = 0; }   // back on your feet
      driver = d; trigger = false; keys.clear(); driverLook.x = driverLook.y = 0;
      updateHud(); if (helpOpen) renderHelp();
    },
    get driving() { return !!driver; },
    // fn(code, event) → true when the key was used (then walk mode ignores it); not for Escape
    onKey(fn) { if (typeof fn === 'function') keyHooks.push(fn); },
    // the keys for the help screen (I) while another script drives: 'key: action · key: action', null = walking again
    setHelp(text) { driveHelp = text || null; if (helpOpen) renderHelp(); },
    // extra keys another script adds to the help screen, same format
    addHelp(text) { if (text && !extraHelp.includes(text)) extraHelp.push(text); if (helpOpen) renderHelp(); },
    // health for the status bar (value of max; null = no health, shown as 100 %); a drop shows the hurt face
    setHealth(value, max = 100) {
      const v = value == null ? null : Number(value);
      if (v != null && health.value != null && v < health.value) { health.ouchUntil = Date.now() + 700; setTimeout(updateHud, 750); }
      health.value = v; health.max = Number(max) || 100; updateHud();
    },
    note: (text, ms) => flash(text, ms),
    parkedCars: () => [...parkedCars.values()],
    get scene() { return appScene; },
    classes() {
      if (!appScene || !bulletParts()) return null;
      return { Mesh: MeshClass, Geometry, Attr, Basic: FlatMaterial, Color: findColorClass(), M4: appCamera.matrixWorld.constructor, V3: appCamera.position.constructor, Q: appCamera.quaternion.constructor };
    },
    rayBuildings: (o, d, max) => rayBuildings(o, d, max),
    hitCar: (o, d, max) => (SHOOT_CARS ? hitCar(o, d, max) : null),
    hitProp: (o, d, max) => (DESTRUCTIBLE_PROPS ? hitProp(o, d, max) : null),
    carObjects: () => carObjects(),
    trafficCars: () => traffic(),
    igniteCar: (car) => igniteCar(car),                            // a car catches fire, then explodes (flamethrower)
    carBurning(car) { const st = damage.get(car); return !!(st && (st.wreck || st.burnUntil)); },
    wreck(car) { let st = damage.get(car); if (!st) damage.set(car, (st = { hits: 0 })); if (!st.wreck) carExploded(car, car.x, car.z); st.wreck = true; st.t0 = performance.now() - CAR_BURN_SECONDS * 1000; car.parked = Infinity; car.speed = 0; },
    propsNear(x, z, r) { return [...props.values()].filter((p) => p.state === 'up' && Math.hypot(p.x - x, p.z - z) - (p.radius || 0) <= r); },
    // test hooks: a bullet on a traffic car (hits), its damage state; explosive: true / false forces that car's roll
    damageCar(car, hits = 1, explosive) { if (explosive !== undefined) car.scExplosive = !!explosive; damageCar(car, hits); const st = damage.get(car); return st ? { hits: st.hits, dead: !!st.dead, boom: !!st.boom, wreck: !!st.wreck } : null; },
    // trees on fire / blown apart (flamethrower, petrol pumps, tests)
    igniteProp: (p) => igniteProp(p),
    igniteTreesAround(x, z, r) { let n = 0; for (const p of props.values()) if ((p.kind === 'tree' || p.kind === 'itree') && p.state !== 'gone' && Math.hypot(p.x - x, p.z - z) <= r && igniteProp(p)) n++; return n; },
    burstTree: (p, x, y, z) => burstTree(p, x ?? p.x, y ?? p.y0, z ?? p.z),
    get burningTrees() { return burningTrees.size; },
    knockProp(p, d) { if (p.state !== 'up') return; p.hits = Math.max(p.hits, hitsOf(p) - 1); damageProp(p, d, { x: p.x, y: p.y0 + 0.05, z: p.z }); },
    // takes a standing prop out of the city for another script to move (the black hole): returns
    // { obj, kind, x, z, y0, h } – obj an Object3D in the scene with its pivot at the prop's foot –
    // or null. The prop is gone for good (also after the app redraws that part of the city).
    takeProp: (p) => takeProp(p),
    spawn: (kind, x, y, z, o) => spawn(kind, x, y, z, o),
    // a bullet's impact: type 'wall' | 'car' | 'ground', at the point, d the shot's direction, n the surface normal (or null)
    impact: (type, at, d, n) => impactFx(type, at, d, n || null),
    bloodMist: (at, d) => bloodMist(at, d),                        // a red spray where a bullet goes into someone
    startEffects: () => startEffects(),
    sound: (kind) => sound(kind),
    blastResidents(x, z, gib = 0, y) { blastEvent(x, z, gib, BLAST_KNOCK_RADIUS, BLAST_PANIC_RADIUS, y); const r = window.scResidents; if (r && r.blast) return r.blast(x, z, BLAST_KNOCK_RADIUS, BLAST_PANIC_RADIUS, PANIC_SECONDS, gib); },
  };
  { const queued = Array.isArray(window.scWalkWeapons) ? window.scWalkWeapons : []; window.scWalkWeapons = { push: (d) => addWeapon(d) }; queued.forEach(addWeapon); }

  function selectWeapon(w) {
    if (!WEAPONS[w] || w === weapon) return;
    weapon = w;
    const code = slotCodeOf(w), ids = code ? slotIds(code) : [];
    flash(WEAPONS[w].name + (ids.length > 1 ? `  ${ids.indexOf(w) + 1}/${ids.length}` : ''));
    updateHud();
  }
  // a number key: the first weapon of its group, or – holding one of the group already – the next
  function pressSlot(code) {
    const ids = slotIds(code);
    if (ids.length) selectWeapon(ids[(ids.indexOf(weapon) + 1) % ids.length]);
  }
  function cycleWeapon(step) {
    const ids = weaponOrder();
    selectWeapon(ids[(ids.indexOf(weapon) + step + ids.length) % ids.length]);
  }

  function makeGun() {
    if (!bulletParts()) return null;
    const Color = findColorClass();
    if (!Color) return null;
    const c = new Color();
    const L = [-0.35, 0.85, 0.4], ll = Math.hypot(...L); L[0] /= ll; L[1] /= ll; L[2] /= ll;
    function builder() {
      const P = [], C = [];
      return {
        P, C,
        // box centred at (x, y, z), size (w, h, d), turned `roll` radians around z, then tilted `tilt` around x
        box(x, y, z, w, h, d, hex, tilt = 0, roll = 0) {
          c.set(hex);
          const hx = w / 2, hy = h / 2, hz = d / 2, ct = Math.cos(tilt), st = Math.sin(tilt), cr = Math.cos(roll), sr = Math.sin(roll);
          const rot = (v) => { const a = v[0] * cr - v[1] * sr, b = v[0] * sr + v[1] * cr; return [a, b * ct - v[2] * st, b * st + v[2] * ct]; };
          const quad = (a, b, e, f, n) => {
            const rn = rot(n), k = 0.3 + 0.7 * Math.max(0, rn[0] * L[0] + rn[1] * L[1] + rn[2] * L[2]);
            for (const v of [a, b, e, a, e, f]) {
              const r = rot([v[0] * hx, v[1] * hy, v[2] * hz]);
              P.push(x + r[0], y + r[1], z + r[2]); C.push(c.r * k, c.g * k, c.b * k);
            }
          };
          quad([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1], [0, 0, 1]);
          quad([1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1], [0, 0, -1]);
          quad([1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1], [1, 0, 0]);
          quad([-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, 0, 0]);
          quad([-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1], [0, 1, 0]);
          quad([-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [0, -1, 0]);
        },
        // prism along z: a regular polygon with `sides` corners (first corner on +x), circumradius r, length d
        prism(x, y, z, r, d, sides, hex) {
          c.set(hex);
          const shade = (nx, ny, nz) => 0.3 + 0.7 * Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
          const tri = (a, b, e, k) => { for (const v of [a, b, e]) { P.push(x + v[0], y + v[1], z + v[2]); C.push(c.r * k, c.g * k, c.b * k); } };
          const z0 = -d / 2, z1 = d / 2;
          for (let i = 0; i < sides; i++) {
            const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2, am = (a0 + a1) / 2;
            const p0 = [Math.cos(a0) * r, Math.sin(a0) * r], p1 = [Math.cos(a1) * r, Math.sin(a1) * r];
            const k = shade(Math.cos(am), Math.sin(am), 0);
            tri([p0[0], p0[1], z0], [p1[0], p1[1], z0], [p1[0], p1[1], z1], k);
            tri([p0[0], p0[1], z0], [p1[0], p1[1], z1], [p0[0], p0[1], z1], k);
            tri([0, 0, z1], [p0[0], p0[1], z1], [p1[0], p1[1], z1], shade(0, 0, 1));
            tri([0, 0, z0], [p1[0], p1[1], z0], [p0[0], p0[1], z0], shade(0, 0, -1));
          }
        },
      };
    }
    const mat = new FlatMaterial({ vertexColors: true, side: 2, fog: false });
    const mesh = (b, m = mat) => {
      const g = new Geometry();
      g.setAttribute('position', new Attr(new Float32Array(b.P), 3));
      g.setAttribute('color', new Attr(new Float32Array(b.C), 3));
      const o = new MeshClass(g, m); o.frustumCulled = false; return o;
    };
    const METAL = '#2c3036', DARK = '#1b1d21', GRIP = '#202226', SKIN = '#c99a7a', SLEEVE = '#34445a';
    const flashMat = new FlatMaterial({ vertexColors: true, side: 2, fog: false, transparent: true, depthWrite: false, blending: 2 });
    const makeFlash = (size) => {
      const fl = builder(), s = size;
      fl.box(0, 0, -0.04 * s, 0.07 * s, 0.016 * s, 0.08 * s, '#ffc45e');
      fl.box(0, 0, -0.04 * s, 0.016 * s, 0.07 * s, 0.08 * s, '#ffc45e');
      fl.box(0, 0, -0.01 * s, 0.05 * s, 0.05 * s, 0.002, '#fff2c0');
      const f = mesh(fl, flashMat); f.visible = false; return f;
    };

    // ---- pistol ----
    const body = builder();
    body.box(0, -0.007, -0.085, 0.03, 0.022, 0.17, DARK);                 // frame under the slide
    body.box(0, -0.016, -0.15, 0.022, 0.008, 0.05, METAL);               // accessory rail
    body.box(0, -0.07, -0.006, 0.031, 0.11, 0.044, GRIP, -0.28);          // grip, raked back
    body.box(0, -0.039, -0.08, 0.011, 0.005, 0.058, DARK);                // trigger guard: bottom…
    body.box(0, -0.028, -0.108, 0.011, 0.025, 0.005, DARK);               // …and front
    body.box(0, -0.026, -0.072, 0.005, 0.018, 0.006, '#4a4e55', 0.25);    // trigger
    body.box(0.001, -0.068, 0.002, 0.044, 0.08, 0.056, SKIN, -0.28);      // hand around the grip
    body.box(0.001, -0.074, -0.034, 0.042, 0.05, 0.022, SKIN, -0.28);     // fingers in front of it
    body.box(-0.02, -0.03, -0.012, 0.012, 0.03, 0.03, SKIN, -0.28);       // ball of the thumb…
    body.box(-0.0195, -0.013, -0.045, 0.011, 0.013, 0.05, SKIN);          // …and the thumb along the frame
    body.box(0.002, -0.12, 0.03, 0.04, 0.045, 0.035, SKIN, 0.2);          // wrist
    body.box(0.006, -0.16, 0.12, 0.062, 0.065, 0.17, SLEEVE, 0.32);       // sleeve, out of view
    const pistol = mesh(body);
    const sl = builder();                                                 // the slide moves back when firing
    sl.box(0, 0.021, -0.1, 0.033, 0.034, 0.2, METAL);
    for (let i = 0; i < 5; i++) for (const sx of [-1, 1])                 // grip serrations at the back
      sl.box(sx * 0.0168, 0.021, -0.012 - i * 0.008, 0.0015, 0.026, 0.0035, DARK);
    sl.box(0.0168, 0.03, -0.075, 0.0015, 0.012, 0.035, '#121315');        // ejection port
    sl.box(0, 0.0405, -0.19, 0.005, 0.007, 0.01, DARK);                   // front sight
    sl.box(-0.009, 0.041, -0.012, 0.007, 0.008, 0.008, DARK);             // rear sight (two posts)
    sl.box(0.009, 0.041, -0.012, 0.007, 0.008, 0.008, DARK);
    sl.box(0, 0.019, -0.2015, 0.015, 0.015, 0.004, '#5a6068');           // barrel end
    sl.box(0, 0.019, -0.2035, 0.008, 0.008, 0.001, '#050505');           // bore
    const slide = mesh(sl);
    pistol.add(slide);
    const pistolFlash = makeFlash(1);
    pistolFlash.position.set(...WEAPONS.pistol.muzzle);
    pistol.add(pistolFlash);

    // ---- minigun: six barrels that spin around the gun's axis (z), housing, carry handle, ammo belt ----
    const mg = builder();
    mg.box(0, 0, -0.005, 0.085, 0.085, 0.13, METAL);                      // housing
    mg.box(0, 0, 0.065, 0.07, 0.07, 0.012, DARK);                         // back plate
    mg.box(0.052, 0.01, 0.0, 0.03, 0.05, 0.09, DARK);                     // motor on the right
    mg.box(0, 0.06, -0.06, 0.012, 0.035, 0.012, DARK);                    // carry handle: front post…
    mg.box(0, 0.06, 0.04, 0.012, 0.035, 0.012, DARK);                     // …back post…
    mg.box(0, 0.08, -0.01, 0.014, 0.012, 0.12, GRIP);                     // …and bar
    mg.box(-0.047, -0.01, -0.01, 0.012, 0.04, 0.05, DARK);                // feed chute on the left
    // Ammo belt hanging down to the left: cartridges lie side by side along the gun's axis, the belt
    // curves down from the feed chute. Spaced so nothing overlaps: the two links of each cartridge
    // wrap round it, the cartridge shows between them, the bullet tip sticks out at the front.
    {
      let bx = -0.063, by = -0.039, ang = -2.2;                           // heading: down and to the left
      for (let i = 0; i < 14; i++) {
        const roll = ang + Math.PI / 2;                                   // cartridge cross-section turned with the belt
        mg.box(bx, by, -0.006, 0.0075, 0.0075, 0.042, '#c8a24a', 0, roll);          // brass case
        mg.box(bx, by, -0.0315, 0.0055, 0.0055, 0.009, '#9a5a2e', 0, roll);         // copper bullet tip
        for (const lz of [-0.016, 0.006]) mg.box(bx, by, lz, 0.0095, 0.0095, 0.006, '#3a3328', 0, roll);   // links
        bx += Math.cos(ang) * 0.0115; by += Math.sin(ang) * 0.0115;
        ang = Math.max(-1.75, ang + 0.05);                                // straightening out, hanging down
      }
    }
    mg.box(0, -0.065, 0.03, 0.03, 0.08, 0.04, GRIP, -0.3);                // pistol grip below
    mg.box(0.002, -0.075, 0.036, 0.044, 0.065, 0.054, SKIN, -0.3);        // hand
    mg.box(0.004, -0.125, 0.09, 0.064, 0.068, 0.16, SLEEVE, 0.45);        // sleeve
    const minigun = mesh(mg);
    const br = builder();
    const R = 0.024;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, x = Math.cos(a) * R, y = Math.sin(a) * R;
      br.box(x, y, -0.25, 0.009, 0.009, 0.36, i % 2 ? '#3a3f46' : '#30343a');   // barrel
      br.box(x, y, -0.4305, 0.005, 0.005, 0.002, '#050505');                      // bore
    }
    br.prism(0, 0, -0.13, 0.039, 0.014, 6, DARK);                         // hexagonal barrel clamps (rotate along)…
    br.prism(0, 0, -0.33, 0.037, 0.012, 6, DARK);                         // …corners on the barrels
    br.prism(0, 0, -0.25, 0.01, 0.36, 6, '#16181b');                      // central spindle
    const barrels = mesh(br);
    minigun.add(barrels);
    const mgFlash = makeFlash(1.6);
    mgFlash.position.set(...WEAPONS.minigun.muzzle);
    minigun.add(mgFlash);

    // ---- AK-47: stamped receiver, wooden furniture, curved bakelite magazine, slanted muzzle brake ----
    // The magazine, the bolt carrier (charging handle on the right) and the left hand are their own
    // meshes: the reload moves them (updateGun). Origin: the receiver above the pistol grip.
    const RCV = '#4a4f56', RCV2 = '#5a6068', BLUED = '#2c3035', WOOD = '#8f4a1f', WOOD2 = '#7a3d18', GRAIN = '#5e2c10', BAKE = '#9a4218';
    const ak = builder();
    ak.box(0, 0, -0.07, 0.034, 0.04, 0.2, RCV);                          // receiver
    ak.box(0, 0.025, -0.06, 0.031, 0.012, 0.165, RCV2);                  // dust cover…
    for (let i = 0; i < 4; i++) ak.box(0, 0.0315, -0.02 - i * 0.04, 0.026, 0.002, 0.004, '#4a4f55');   // …and its ribs
    ak.box(0.0172, 0.004, -0.085, 0.001, 0.014, 0.05, '#121315');         // ejection port (right)
    ak.box(0.018, -0.006, -0.03, 0.003, 0.006, 0.075, '#4b5056');         // safety lever (right)
    ak.box(0, 0.006, -0.175, 0.038, 0.048, 0.03, RCV2);                  // trunnion at the front of the receiver
    ak.box(0, 0.034, -0.172, 0.022, 0.014, 0.03, BLUED);                 // rear sight block…
    ak.box(0, 0.043, -0.16, 0.012, 0.004, 0.04, '#4a4f55', 0.08);        // …and its leaf
    ak.box(0, -0.01, -0.25, 0.04, 0.034, 0.13, WOOD);                    // lower handguard
    ak.box(0, 0.03, -0.25, 0.03, 0.022, 0.12, WOOD2);                    // upper handguard round the gas tube
    for (const gz of [-0.21, -0.25, -0.29]) for (const sx of [-1, 1]) ak.box(sx * 0.0202, -0.012, gz, 0.0012, 0.02, 0.006, GRAIN);   // finger grooves
    ak.box(0, -0.01, -0.318, 0.042, 0.036, 0.008, RCV2);                 // handguard retainer
    ak.box(0, 0.03, -0.35, 0.015, 0.015, 0.07, RCV);                     // gas tube…
    ak.box(0, 0.022, -0.392, 0.022, 0.034, 0.022, BLUED);                // …gas block
    ak.prism(0, 0, -0.39, 0.009, 0.2, 8, BLUED);                         // barrel
    ak.box(0, -0.015, -0.4, 0.004, 0.004, 0.16, '#4a4f55');              // cleaning rod under it
    ak.box(0, 0.012, -0.468, 0.016, 0.03, 0.016, BLUED);                 // front sight base…
    ak.box(0, 0.042, -0.468, 0.022, 0.03, 0.006, BLUED);                 // …its hood…
    ak.box(0, 0.036, -0.468, 0.003, 0.02, 0.003, '#0c0d0e');             // …and the post
    ak.box(0, 0.001, -0.505, 0.022, 0.022, 0.04, '#26292d');             // muzzle brake…
    ak.box(0.004, 0.009, -0.515, 0.018, 0.01, 0.024, '#16181a', 0.6);    // …cut slanted on top
    ak.box(0, 0.001, -0.5255, 0.012, 0.012, 0.002, '#050505');           // bore
    ak.box(0, -0.065, 0.012, 0.026, 0.075, 0.034, '#5a2a12', -0.32);     // pistol grip
    for (let i = 0; i < 4; i++) ak.box(0, -0.05 - i * 0.014, 0.014 + i * 0.005, 0.0275, 0.003, 0.03, '#4a220e', -0.32);   // its grooves
    ak.box(0, -0.034, -0.034, 0.011, 0.004, 0.06, BLUED);                // trigger guard: bottom…
    ak.box(0, -0.026, -0.062, 0.011, 0.02, 0.004, BLUED);                // …front
    ak.box(0, -0.027, -0.03, 0.004, 0.016, 0.005, '#4a4e55', 0.3);       // trigger
    ak.box(0, -0.016, 0.1, 0.032, 0.05, 0.14, WOOD, 0.14);               // stock (mostly out of view)
    ak.box(0, -0.004, 0.06, 0.034, 0.02, 0.08, WOOD2, 0.1);
    const akRoot = mesh(ak);
    // the magazine: pivot at its top in the magazine well; curved forward like a banana
    const mgz = builder();
    {
      let y = -0.006, z = 0, a = 0.06;
      for (let i = 0; i < 6; i++) {
        mgz.box(0, y - 0.014, z, 0.022, 0.03, 0.05, i % 2 ? BAKE : '#8c3b15', a);
        mgz.box(0.0113, y - 0.014, z, 0.0012, 0.02, 0.034, '#6e2c0e', a);   // the ribs on both sides
        mgz.box(-0.0113, y - 0.014, z, 0.0012, 0.02, 0.034, '#6e2c0e', a);
        y -= Math.cos(a) * 0.026; z -= Math.sin(a) * 0.026; a += 0.085;
      }
      mgz.box(0, y - 0.006, z - 0.004, 0.025, 0.01, 0.054, '#3a1a0a', a);      // floor plate
      mgz.box(0, 0.002, -0.004, 0.02, 0.006, 0.044, '#c8a24a');                 // a round on top (brass)
    }
    const akMag = mesh(mgz);
    akMag.position.set(0, -0.02, -0.095);
    akMag.userData.rest = [0, -0.02, -0.095];
    akRoot.add(akMag);
    const bc = builder();                                                // bolt carrier: charging handle on the right
    bc.box(0.0185, 0.012, -0.112, 0.006, 0.01, 0.06, '#4a4f55');
    bc.box(0.026, 0.012, -0.139, 0.012, 0.012, 0.012, '#555a61');
    const akBolt = mesh(bc);
    akRoot.add(akBolt);
    // left hand, built round its own centre so the reload can turn it (palm down on the handguard
    // at rest: fingers up the left side, thumb up the right); the forearm is its own mesh, one unit
    // long along z, stretched every frame from the back of the hand to the elbow (AK_ELBOW_KEYS)
    const lh = builder();
    lh.box(0, 0, 0, 0.05, 0.036, 0.06, SKIN);
    lh.box(-0.019, 0.026, 0, 0.011, 0.034, 0.055, SKIN);                 // fingers
    lh.box(0.024, 0.02, -0.002, 0.01, 0.022, 0.05, SKIN);                // thumb
    const akHand = mesh(lh);
    akHand.rotation.order = 'YXZ';
    akRoot.add(akHand);
    const fa = builder();
    fa.box(0, 0, 0.5, 0.044, 0.044, 1, SLEEVE);
    fa.box(0, 0, 0.012, 0.042, 0.042, 0.024, SKIN);                      // wrist out of the sleeve
    const akArm = mesh(fa);
    akRoot.add(akArm);
    // right hand round the pistol grip (its own mesh: it racks the charging handle), with its forearm
    const rh = builder();
    rh.box(0, 0, 0, 0.044, 0.062, 0.054, SKIN, -0.32);
    rh.box(-0.02, 0.046, -0.02, 0.011, 0.026, 0.05, SKIN, -0.2);          // thumb over the top of the grip
    rh.box(0.002, -0.003, -0.032, 0.042, 0.04, 0.02, SKIN, -0.32);       // fingers, trigger finger along the guard
    const akRHand = mesh(rh);
    akRoot.add(akRHand);
    const fr = builder();
    fr.box(0, 0, 0.5, 0.06, 0.06, 1, SLEEVE);
    const akRArm = mesh(fr);
    akRoot.add(akRArm);
    const akFlash = makeFlash(1.5);
    akFlash.position.set(...WEAPONS.ak47.muzzle);
    akRoot.add(akFlash);
    // brass flying out of the ejection port (in the weapons' scene, not on the gun)
    const casingGeo = builder();
    casingGeo.box(0, 0, 0, 0.006, 0.006, 0.018, '#d2aa52');
    casingGeo.box(0, 0, -0.0095, 0.0045, 0.0045, 0.002, '#9a7a34');
    const casings = Array.from({ length: 8 }, () => { const m = mesh(casingGeo); m.visible = false; m.userData.v = [0, 0, 0]; m.userData.life = 0; return m; });

    const scene = new appScene.constructor();
    pistol.rotation.order = minigun.rotation.order = akRoot.rotation.order = 'YXZ';   // yaw, then pitch, then roll around the barrel
    scene.add(pistol, minigun, akRoot, ...casings);
    // weapons from other scripts: they build their model with the same tools
    const models = { pistol: { root: pistol, flash: pistolFlash, slide }, minigun: { root: minigun, flash: mgFlash, barrels },
      ak47: { root: akRoot, flash: akFlash, mag: akMag, bolt: akBolt, hand: akHand, arm: akArm, rhand: akRHand, rarm: akRArm,
        v: new cam.position.constructor(), z: new cam.position.constructor(0, 0, 1) } };
    for (const [id, W] of Object.entries(WEAPONS)) {
      if (!W.plugin) continue;
      try {
        const r = W.plugin.build({ builder, mesh, makeFlash, colors: { METAL, DARK, GRIP, SKIN, SLEEVE } }) || {};
        if (!r.root) continue;
        const fl = r.flash || makeFlash(1);
        fl.position.set(...W.muzzle);
        if (!fl.parent) r.root.add(fl);
        r.root.rotation.order = 'YXZ';
        scene.add(r.root);
        models[id] = { ...r, root: r.root, flash: fl };
      } catch (e) { console.warn('[walk] weapon', id, e); }
    }
    if (!mat.isMeshBasicMaterial) {   // only a lit material was found: give the gun scene a plain white light
      let light = null;
      appScene.traverse((o) => {
        if (light) return;
        if (o.isAmbientLight) light = new o.constructor('#ffffff', 1);
        else if (o.isHemisphereLight) light = new o.constructor('#ffffff', '#ffffff', 1);
      });
      if (light) scene.add(light);
    }
    const gcam = new cam.constructor(FOV, 1, 0.01, 10);
    return {
      scene, cam: gcam, shotAt: -1, phase: 0, walk: 0, sx: 0, sy: 0,
      models, casings, casingNext: 0,
    };
  }

  function gunFired() {
    if (!gun) return;
    gun.shotAt = 0;
    const f = gun.models[shown].flash;
    f.rotation.z = Math.random() * Math.PI;
  }

  // Called every frame from stepWalk: spins the minigun and fires it while the button is held.
  function stepWeapons(dt) {
    // plugin weapons with `auto: true` (the flamethrower) keep firing while the button is held
    const pw = WEAPONS[weapon] && WEAPONS[weapon].plugin;
    if (trigger && pw && pw.auto && shown === weapon && !driver) firePlugin(weapon);
    const held = trigger && weapon === 'minigun' && shown === 'minigun' && swap < 0.3;
    spin = held ? Math.min(1, spin + dt / MINIGUN_SPINUP) : Math.max(0, spin - dt / MINIGUN_SPINDOWN);
    spinAngle += spin * MINIGUN_SPIN_SPEED * dt;
    whir(spin);
    if (held && spin >= 1) {
      fireAcc += dt * MINIGUN_RATE;
      while (fireAcc >= 1) { fireAcc -= 1; shoot('minigun'); }
    } else fireAcc = Math.min(fireAcc, 1);
    stepAk(dt);
  }

  // AK-47: fires while held, reloads by itself when the magazine is empty. Switching away stops a
  // reload; coming back with an empty magazine starts it again.
  function stepAk(dt) {
    akHeat = Math.max(0, akHeat - dt * (trigger ? 1 : 8));
    const inHands = weapon === 'ak47' && shown === 'ak47' && !driver;
    if (!inHands) { if (akReload >= 0) { akReload = -1; updateHud(); } akAcc = 0; return; }
    if (akPin != null) { akReload = akPin * AK_RELOAD; return; }
    if (akReload >= 0) {
      const t0 = akReload;
      akReload += dt;
      for (const [at, kind] of AK_RELOAD_SOUNDS) if (t0 < at * AK_RELOAD && akReload >= at * AK_RELOAD) sound(kind);
      if (akReload >= AK_RELOAD) { akReload = -1; akAmmo = AK_MAG; akAcc = 0; updateHud(); }
      return;
    }
    if (akAmmo <= 0 && swap < 0.3 && performance.now() - akLast > 150) { akReload = 0; akAcc = 0; updateHud(); return; }
    if (trigger && swap < 0.3) {
      akAcc += dt * AK_RATE;
      while (akAcc >= 1 && akAmmo > 0) { akAcc -= 1; shoot('ak47'); }
      if (akAmmo <= 0) akAcc = 0;
    } else akAcc = 0;
  }
  // when in the reload (share of AK_RELOAD) each sound plays: catch released, magazine rocked in, bolt back and forward
  const AK_RELOAD_SOUNDS = [[0.15, 'magout'], [0.52, 'magin'], [0.7, 'rack'], [0.75, 'rackfwd']];

  // keyframes [share of the reload, value …] → the values at f (eased between keys)
  function keyed(keys, f) {
    if (f <= keys[0][0]) return keys[0].slice(1);
    for (let i = 1; i < keys.length; i++) if (f <= keys[i][0]) {
      const a = keys[i - 1], b = keys[i], u = (f - a[0]) / (b[0] - a[0] || 1), k = u * u * (3 - 2 * u);
      return a.slice(1).map((v, j) => v + (b[j + 1] - v) * k);
    }
    return keys[keys.length - 1].slice(1);
  }
  // The AK's reload, as shares of AK_RELOAD: the gun tilts over; the left hand leaves the handguard,
  // the empty magazine drops out of view (0.15–0.3), the hand comes up with a full one, hooks its
  // front lip in and rocks it back (0.52, click) and goes back to the handguard; the right hand racks
  // the bolt back (0.7) and lets it fly forward (0.75); the gun levels out. The hands' paths keep
  // clear of the gun (receiver ±0.017 wide, magazine ±0.011 below the well): never a straight line
  // through it. The left arm never reaches over: the camera is left of the gun, it would fill the view.
  const AK_TILT_KEYS = [[0, 0], [0.14, 1], [0.8, 1], [1, 0]];
  // the left hand's centre (gun model coordinates) and its roll around the barrel's axis
  const AK_HAND_KEYS = [[0, -0.004, -0.034, -0.25, 0], [0.1, -0.004, -0.034, -0.25, 0],
    [0.2, -0.037, -0.075, -0.13, 0], [0.3, -0.04, -0.32, -0.12, 0],                        // to the magazine, down out of view
    [0.42, -0.037, -0.11, -0.11, 0], [0.52, -0.037, -0.08, -0.12, 0],                      // up with the full one, rocked in
    [0.58, -0.065, -0.05, -0.2, 0.3], [0.65, -0.004, -0.034, -0.25, 0]];                   // round the left, back on the handguard
  // where its forearm goes (the elbow, out of view low on the left)
  const AK_ELBOW_KEYS = [[0, -0.07, -0.17, -0.12], [0.1, -0.07, -0.17, -0.12], [0.2, -0.08, -0.2, -0.04], [0.3, -0.08, -0.35, -0.04],
    [0.42, -0.09, -0.22, -0.04], [0.52, -0.1, -0.2, -0.04], [0.65, -0.07, -0.17, -0.12]];
  // the right hand leaves the grip, goes up the right side (clear of the receiver: it's 0.017 wide,
  // the knob sticks out to 0.032), pulls the charging handle back with the bolt and goes back;
  // its elbow is low behind on the right, so the arm never crosses the gun or the view
  const AK_RHAND_KEYS = [[0, 0.001, -0.072, 0.02], [0.5, 0.001, -0.072, 0.02], [0.53, 0.004, -0.1, 0.03], [0.57, 0.062, -0.075, 0.01], [0.61, 0.058, 0.016, -0.135],
    [0.62, 0.058, 0.016, -0.135], [0.7, 0.058, 0.016, -0.065], [0.75, 0.072, 0.02, -0.065], [0.81, 0.062, -0.075, 0.01], [0.86, 0.004, -0.1, 0.03], [0.9, 0.001, -0.072, 0.02]];
  const AK_RELBOW_KEYS = [[0, 0.01, -0.2, 0.2], [0.5, 0.01, -0.2, 0.2], [0.6, 0.12, -0.16, 0.12], [0.75, 0.12, -0.16, 0.14], [0.9, 0.01, -0.2, 0.2]];
  const AK_MAG_KEYS = [[0.3, 0, -0.23, 0.02, 0.45], [0.42, 0, -0.03, -0.012, 0.45], [0.52, 0, 0, 0, 0]];   // the full one: offset x, y, z, tilt
  const AK_BOLT_KEYS = [[0, 0], [0.62, 0], [0.7, 0.07], [0.72, 0.07], [0.75, 0]];
  let akTilt = 0;
  function ejectCasing() {
    const m = gun && gun.models.ak47;
    if (!m || !gun.casings) return;
    const c = gun.casings[gun.casingNext++ % gun.casings.length];
    m.root.updateMatrixWorld();
    c.position.set(0.02, 0.008, -0.085); m.root.localToWorld(c.position);
    c.userData.v = [rnd(0.45, 0.8), rnd(0.3, 0.6), rnd(0.05, 0.2)];
    c.userData.life = 0.7; c.visible = true; c.rotation.set(rnd(0, 6), rnd(0, 6), 0);
  }

  function updateGun() {
    const g = gun, m = gunMotion, dt = m.dt;
    for (const c of g.casings) if (c.visible) {                    // brass tumbling away to the right
      const u = c.userData;
      if ((u.life -= dt) <= 0) { c.visible = false; continue; }
      u.v[1] -= 3.2 * dt;
      c.position.x += u.v[0] * dt; c.position.y += u.v[1] * dt; c.position.z += u.v[2] * dt;
      c.rotation.x += 22 * dt; c.rotation.y += 15 * dt;
    }
    // switching: lower the current weapon, swap, raise the new one
    if (shown !== weapon) { swap = shown === 'none' ? 1 : Math.min(1, swap + dt / 0.2); if (swap >= 1) { shown = weapon; g.shotAt = -1; } }
    else swap = Math.max(0, swap - dt / 0.25);
    if (shown === 'none') { for (const k in g.models) g.models[k].root.visible = false; m.lookX = m.lookY = m.moved = 0; return; }
    if (!g.models[shown]) shown = weapon = 'pistol';
    const W = WEAPONS[shown], model = g.models[shown];
    for (const k in g.models) g.models[k].root.visible = k === shown;
    // recoil: snaps back and up in 30 ms, settles in ~0.2 s
    let kick = 0, back = 0;
    if (g.shotAt >= 0) {
      const t = (g.shotAt += dt);
      kick = t < 0.03 ? t / 0.03 : Math.exp(-(t - 0.03) / 0.06);
      back = t < 0.02 ? t / 0.02 : t < 0.05 ? 1 : Math.max(0, 1 - (t - 0.05) / 0.05);
      model.flash.visible = t < (shown === 'minigun' ? 0.03 : 0.045);
      model.flash.scale.setScalar(0.8 + 0.5 * Math.random());
      if (t > 0.6) g.shotAt = -1;
    } else model.flash.visible = false;
    kick *= W.kick;
    if (model.slide) model.slide.position.z = 0.04 * back;
    if (model.bolt) {                                                // AK-47: bolt kicks back per shot; the reload
      const r = akReload >= 0 ? akReload / AK_RELOAD : -1, rest = model.mag.userData.rest;
      let mo = [0, 0, 0, 0];
      if (r >= 0.15 && r < 0.3) { const u = (r - 0.15) / 0.15; mo = [0, -0.32 * u * u, 0.04 * u, 0.9 * u]; }   // the empty one falls
      else if (r >= 0.3) mo = keyed(AK_MAG_KEYS, r);
      model.mag.position.set(rest[0] + mo[0], rest[1] + mo[1], rest[2] + mo[2]);
      model.mag.rotation.x = mo[3];
      const f = Math.max(0, r), h = keyed(AK_HAND_KEYS, f), rh = keyed(AK_RHAND_KEYS, f);
      model.hand.position.set(h[0], h[1], h[2]);
      model.hand.rotation.z = h[3];
      model.rhand.position.set(rh[0], rh[1], rh[2]);
      // each forearm: a unit box stretched from the back of the hand to the elbow
      const arm = (m, w, e) => {
        const v = model.v.set(e[0] - w[0], e[1] - w[1], e[2] - w[2]), len = v.length();
        m.position.set(w[0], w[1], w[2]);
        m.quaternion.setFromUnitVectors(model.z, v.multiplyScalar(1 / (len || 1)));
        m.scale.set(1, 1, len);
      };
      arm(model.arm, [h[0], h[1], h[2] + 0.028], keyed(AK_ELBOW_KEYS, f));
      arm(model.rarm, [rh[0], rh[1] - 0.025, rh[2] + 0.03], keyed(AK_RELBOW_KEYS, f));
      model.bolt.position.z = r >= 0 ? keyed(AK_BOLT_KEYS, r)[0] : 0.035 * back;
      akTilt = r >= 0 ? keyed(AK_TILT_KEYS, r)[0] : 0;
    }
    let shake = 0;
    if (model.barrels) {
      model.barrels.rotation.z = spinAngle;
      shake = spin * (trigger && shown === 'minigun' && spin >= 1 ? 0.004 : 0.0012);   // the whole gun hums and judders
    }
    // walking bob and look lag
    const moving = dt > 0 ? Math.min(1, m.moved / dt / 0.6) : 0;
    g.walk += (moving - g.walk) * Math.min(1, dt * 8);
    g.phase += m.moved / 0.09 * Math.PI;
    const lag = Math.min(1, dt * 10);
    g.sx += (Math.max(-60, Math.min(60, m.lookX)) * 0.0004 - g.sx) * lag;
    g.sy += (Math.max(-60, Math.min(60, m.lookY)) * 0.0004 - g.sy) * lag;
    m.lookX = m.lookY = m.moved = 0;
    const b = GUN_BOB, j = () => (Math.random() * 2 - 1) * shake;
    const s = swap * swap, tl = shown === 'ak47' ? akTilt : 0;   // tl: the AK turned over for its reload
    g.models[shown].root.position.set(
      W.at[0] + b * (Math.sin(g.phase) * 0.006 * g.walk - g.sx) + j() - tl * 0.04,
      W.at[1] + b * (-Math.abs(Math.cos(g.phase)) * 0.005 * g.walk + g.sy) + kick * 0.008 + j() - s * 0.25 + tl * 0.025,
      W.at[2] + kick * 0.035 + j() + tl * 0.03);
    const turn = aimTurn(W);
    g.models[shown].root.rotation.set(turn[0] + kick * 0.22 - s * 0.6 + tl * 0.16, turn[1] + b * g.sx * 2 + tl * 0.22, turn[2] + b * Math.sin(g.phase) * 0.02 * g.walk + tl * 0.5);
    const el = renderer.domElement;
    g.cam.aspect = (el.clientWidth || 1) / (el.clientHeight || 1);
    g.cam.updateProjectionMatrix();
  }

  function drawGun(render) {
    if (!SHOW_GUN || !SHOOTING || gunFailed || driver) return;
    try {
      if (!gun) {
        gun = makeGun(); if (!gun) return;
        // every weapon and muzzle flash compiled now, not at its first shot (core 1.16)
        const c = window.scCore, hidden = [];
        if (c && c.compile) {
          gun.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
          try { c.compile(gun.scene, gun.cam); } catch (e) { console.warn('[walk] weapons warm', e); }
          for (const o of hidden) o.visible = false;
        }
      }
      updateGun();
      const ac = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      try { render(gun.scene, gun.cam); } finally { renderer.autoClear = ac; }
    } catch (e) { gunFailed = true; console.warn('[walk] weapons', e); }
  }

  // Where the bullet starts: just in front of the drawn muzzle, in the same direction from the eye.
  function muzzleWorld(o) {
    if (!gun) return null;
    const f = gun.models[shown].flash;
    f.parent.updateMatrixWorld();
    const v = f.getWorldPosition(new (cam.position.constructor)());
    v.normalize().applyQuaternion(cam.quaternion).multiplyScalar(0.05);
    return { x: o.x + v.x, y: o.y + v.y, z: o.z + v.z };
  }

  // the minigun's motor: a low hum that rises with the spin
  let whirNodes = null;
  function whir(level) {
    if (!SOUND || (!whirNodes && level <= 0)) return;
    try {
      audio = audio || (window.scCore && window.scCore.audio ? window.scCore.audio() : new AudioContext());
      if (!whirNodes) {
        const osc = audio.createOscillator(), f = audio.createBiquadFilter(), g = audio.createGain();
        osc.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 900; g.gain.value = 0;
        osc.connect(f); f.connect(g); g.connect(out(audio)); osc.start();
        whirNodes = { osc, g };
      }
      const t = audio.currentTime;
      whirNodes.osc.frequency.setTargetAtTime(45 + 170 * level, t, 0.03);
      whirNodes.g.gain.setTargetAtTime(0.07 * level, t, 0.03);
    } catch {}
  }

  const rnd = (a, b) => a + Math.random() * (b - a);
  // ---------- trees and lamps ----------
  // Three kinds of props, found by their shape and colour in what the app draws:
  // - trees on open land: separate instanced trunks + crowns (one instance per tree);
  // - trees on lots and squares: a brown trunk block with two green crown balls, merged into a
  //   bigger mesh (a city block, a square) – and again in the building's own hidden copy;
  // - street lamps: a grey post with a light-yellow lamp head, merged into the squares' mesh (and the
  //   highways' road mesh); the road lamps are the app's own instanced posts (view.lampPosts);
  // - benches (wooden seat and back on two grey legs) and fountains (stone basin with water),
  //   also merged into the squares' mesh.
  // First hit: the prop shakes. PROP_HITS hits (trees: TREE_HITS): it snaps at the foot and falls over, away from you,
  // and stays down. Merged props are cut out of their mesh into a mesh of their own to fall.
  // Benches and fountains don't fall: they break apart (splinters; stone chunks and a burst of water).
  // - bushes (#4e8a3e / #5f9a45) and wooden footbridges (deck #b0814f, rails #7a5634) – the parks of
  //   the landmarks script – break apart too (leaves and twigs; planks and a splash).
  // A prop that breaks sends sc:prop-broken { kind, x, z, radius }.
  const props = new Map();          // key → prop
  const fallen = new Map();         // key → { axis, angle } of props that went down (to redo after a rebuild)
  let propSig = '', propsAt = 0;
  const meshProps = new WeakMap();  // geometry → { msig, found: [{ key, make, tris }] }
  const noProps = new WeakMap();    // indexed geometry → attribute versions when it held no props
  const propKey = (kind, x, z) => kind + ':' + Math.round(x * 50) + ',' + Math.round(z * 50);
  const isOurs = (o) => { for (let p = o; p; p = p.parent) if ((p.userData && (p.userData.scProp || p.userData.scNuke || p.userData.scServices)) || p.name === 'sc-residents' || p.name === 'sc-nuke' || p.name === 'sc-services') return true; return false; };

  function scanProps() {
    if (!DESTRUCTIBLE_PROPS || !appScene || !bulletParts()) return;
    const C = findColorClass(); if (!C) return;
    const meshes = [], inst = [];
    const lin = (hex) => { const c = new C(hex); return [c.r, c.g, c.b]; };
    const POLE = lin('#4b5058'), LAMP = lin('#f3e3a6'), TRUNK = lin('#8a5a3b'), WOOD = lin('#a0703c'), STONE = lin('#cfc6b6'), WATER = lin('#69c3e6');
    const BUSH = [lin('#4e8a3e'), lin('#5f9a45')], DECK = lin('#b0814f'), RAIL = lin('#7a5634');
    const PROP_COLOURS = [POLE, LAMP, TRUNK, WOOD, STONE, WATER, ...BUSH, DECK, RAIL];
    const sameColour = (col, i, c) => Math.abs(col.getX(i) - c[0]) < 0.003 && Math.abs(col.getY(i) - c[1]) < 0.003 && Math.abs(col.getZ(i) - c[2]) < 0.003;
    // does an indexed mesh hold any prop's colour? (the highways' lamps are merged that way)
    const holdsProps = (g) => {
      const col = g.attributes.color, idx = g.index, n = idx ? idx.count : col.count;
      for (let t = 0; t < n; t += 3) {
        const v = idx ? idx.getX(t) : t;
        for (const c of PROP_COLOURS) if (sameColour(col, v, c)) return true;
      }
      return false;
    };
    appScene.traverse((o) => {
      if (isOurs(o)) return;
      if (o.isInstancedMesh) { const p = o.geometry && o.geometry.parameters; if (p && Math.abs(p.width - 0.045) < 1e-4 && Math.abs(p.height - 0.12) < 1e-4) inst.push(o); return; }
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.color || !o.geometry.attributes.position) return;
      // merged road-side meshes (the highways' lamps) are indexed: flatten those that hold props, so
      // their triangles can be read and cut like the rest (other indexed meshes, e.g. buildings, stay as they are)
      if (o.geometry.index) {
        const g = o.geometry, v = g.index.version + ',' + g.attributes.color.version;
        if (noProps.get(g) === v) return;
        if (!holdsProps(g)) { noProps.set(g, v); return; }
        const old = o.geometry; o.geometry = old.toNonIndexed(); old.dispose(); }
      meshes.push(o);
    });
    const lampView = window.scCore && typeof window.scCore.view === 'function' ? window.scCore.view() : null;
    const lampPosts = lampView && lampView.lampPosts && lampView.lampPosts.object;
    const sig = meshes.map((m) => m.geometry.uuid).join() + '|' + inst.map((m) => m.uuid).join()
      + '|' + (lampPosts ? lampPosts.children.map((c) => c.uuid + ':' + c.count).join() : '');
    if (sig === propSig) return;
    propSig = sig;
    const old = props; const next = new Map();
    const add =(key, make) => { let p = next.get(key); if (!p) { const before = old.get(key); p = make(); if (before) { p.hits = before.hits; p.copy = before.copy; p.state = before.state; p.fall = before.fall; p.wobble = before.wobble; p.fire = before.fire; p.burnK = before.burnK; p.burnA = before.burnA; p.burnt = before.burnt; p.burnGeo = before.burnGeo; if (before.fire) burningTrees.delete(before); } next.set(key, p); } return p; };

    // --- merged trees and lamps --- (what a mesh holds is kept per geometry, its place and its
    // attributes' versions: a rescan reads only the meshes that are new, moved or changed)
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      const msig = meshSig(mesh, mesh.matrixWorld);
      let c = meshProps.get(mesh.geometry);
      if (!c || c.msig !== msig) { c = { msig, found: readProps(mesh) }; meshProps.set(mesh.geometry, c); }
      if (!c.found.length) continue;
      let shown = true; for (let q = mesh; q; q = q.parent) if (!q.visible) shown = false;
      for (const f of c.found) add(f.key, f.make).sources.push({ mesh, tris: f.tris, shown });
    }
    function readProps(mesh) {
      const found = [];
      const g = mesh.geometry, pos = g.attributes.position, col = g.attributes.color, n = Math.floor(pos.count / 3);
      const e = mesh.matrixWorld.elements;
      const W = (i) => [e[0] * pos.getX(i) + e[4] * pos.getY(i) + e[8] * pos.getZ(i) + e[12], e[1] * pos.getX(i) + e[5] * pos.getY(i) + e[9] * pos.getZ(i) + e[13], e[2] * pos.getX(i) + e[6] * pos.getY(i) + e[10] * pos.getZ(i) + e[14]];
      const same = (i, c) => Math.abs(col.getX(i) - c[0]) < 0.003 && Math.abs(col.getY(i) - c[1]) < 0.003 && Math.abs(col.getZ(i) - c[2]) < 0.003;
      const poles = [], trunks = [], heads = [], woods = [], basins = [], lowPoles = [], bushes = [], bridges = [];
      const cluster = (list, k, near = 0.06) => {
        const i = k * 3, a = W(i), b = W(i + 1), c = W(i + 2), cx = (a[0] + b[0] + c[0]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
        let cl = list.find((q) => Math.abs(q.cx - cx) < near && Math.abs(q.cz - cz) < near);   // props stand ≥ 0.3 apart
        if (!cl) list.push(cl = { cx, cz, tris: [], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
        cl.tris.push(k);
        for (const v of [a, b, c]) for (let j = 0; j < 3; j++) { cl.lo[j] = Math.min(cl.lo[j], v[j]); cl.hi[j] = Math.max(cl.hi[j], v[j]); }
      };
      // grouped by touching: a triangle joins the cluster whose box (+ slack) it overlaps (a bush's
      // two balls, a bridge's planks and rails are drawn one after the other)
      const clusterTouch = (list, k, slack) => {
        const i = k * 3, a = W(i), b = W(i + 1), c = W(i + 2);
        const lo = [0, 1, 2].map((j) => Math.min(a[j], b[j], c[j])), hi = [0, 1, 2].map((j) => Math.max(a[j], b[j], c[j]));
        let cl = null;
        for (let q = list.length - 1; q >= 0 && !cl; q--) { const o = list[q]; if ([0, 1, 2].every((j) => lo[j] <= o.hi[j] + slack && hi[j] >= o.lo[j] - slack)) cl = o; }
        if (!cl) list.push(cl = { tris: [], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
        cl.tris.push(k);
        for (let j = 0; j < 3; j++) { cl.lo[j] = Math.min(cl.lo[j], lo[j]); cl.hi[j] = Math.max(cl.hi[j], hi[j]); }
      };
      for (let k = 0; k < n; k++) {
        const i = k * 3;
        if (same(i, POLE) && same(i + 2, POLE)) { cluster(poles, k); lowPoles.push(k); }
        else if (same(i, TRUNK) && same(i + 2, TRUNK)) cluster(trunks, k);
        else if (same(i, LAMP) && same(i + 2, LAMP)) heads.push(k);
        else if (same(i, WOOD) && same(i + 2, WOOD)) cluster(woods, k, 0.13);
        else if ((same(i, STONE) && same(i + 2, STONE)) || (same(i, WATER) && same(i + 2, WATER))) cluster(basins, k, 0.5);
        else if (BUSH.some((c) => same(i, c) && same(i + 2, c))) clusterTouch(bushes, k, 0.004);
        else if ((same(i, DECK) && same(i + 2, DECK)) || (same(i, RAIL) && same(i + 2, RAIL))) clusterTouch(bridges, k, 0.01);
      }
      if (!poles.length && !trunks.length && !woods.length && !basins.length && !bushes.length && !bridges.length) return found;
      const centroid = (k) => { const a = W(k * 3), b = W(k * 3 + 1), c = W(k * 3 + 2); return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]; };
      for (const p of poles) {
        const w = Math.max(p.hi[0] - p.lo[0], p.hi[2] - p.lo[2]), h = p.hi[1] - p.lo[1];
        if (w > 0.04 || h < 0.2 || h > 0.45) continue;
        const x = (p.lo[0] + p.hi[0]) / 2, z = (p.lo[2] + p.hi[2]) / 2, top = p.hi[1];
        const head = heads.filter((k) => { const c = centroid(k); return Math.abs(c[0] - x) < 0.045 && Math.abs(c[2] - z) < 0.045 && c[1] > top - 0.01 && c[1] < top + 0.07; });
        found.push({ key: propKey('lamp', x, z), make: () => ({ kind: 'lamp', key: propKey('lamp', x, z), x, z, y0: p.lo[1], sources: [], hits: 0, state: 'up',
          parts: [{ cyl: true, r: 0.018, y0: p.lo[1], y1: top }, { c: [x, top + 0.015, z], r: 0.042 }], hc: top + 0.015 - p.lo[1], rc: 0.03 }), tris: [...p.tris, ...head] });
      }
      for (const b of woods) {
        // a bench: the seat + back (0.16 × 0.06), with the grey legs underneath
        const w = Math.max(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2]);
        if (w > 0.22 || b.lo[1] < 0.04 || b.hi[1] > 0.14) continue;
        const x = (b.lo[0] + b.hi[0]) / 2, z = (b.lo[2] + b.hi[2]) / 2;
        const legs = lowPoles.filter((k) => { const c = centroid(k); return c[1] < 0.065 && Math.abs(c[0] - x) < 0.1 && Math.abs(c[2] - z) < 0.1; });
        found.push({ key: propKey('bench', x, z), make: () => ({ kind: 'bench', key: propKey('bench', x, z), x, z, y0: 0.03, sources: [], hits: 0, state: 'up', breaks: true,
          parts: [{ c: [x, 0.075, z], r: 0.085 }], hc: 0.08, rc: 0.08, radius: 0.08, colors: ['#a0703c', '#8a5f33', '#b5834d', '#4b5058'] }), tris: [...b.tris, ...legs] });
      }
      for (const b of basins) {
        // a fountain: stone basin (round or square, up to 0.84 across) with water
        const w = Math.max(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2]);
        if (w < 0.2 || w > 1 || b.tris.length < 12) continue;
        const x = (b.lo[0] + b.hi[0]) / 2, z = (b.lo[2] + b.hi[2]) / 2, R = w / 2;
        found.push({ key: propKey('fountain', x, z), make: () => ({ kind: 'fountain', key: propKey('fountain', x, z), x, z, y0: 0.03, sources: [], hits: 0, state: 'up', breaks: true,
          parts: [{ cyl: true, r: R, y0: 0.03, y1: b.hi[1] }], hc: b.hi[1] - 0.03, rc: R, radius: R, reach: R + 0.1, top: b.hi[1], colors: ['#cfc6b6', '#bdb3a2', '#ddd6c9'] }), tris: b.tris });
      }
      for (const b of bushes) {
        // a bush (landmarks' parks): two squashed green balls, up to 0.3 across
        const w = Math.max(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2]);
        if (w < 0.04 || w > 0.3 || b.hi[1] > 0.2 || b.tris.length < 12) continue;
        const x = (b.lo[0] + b.hi[0]) / 2, z = (b.lo[2] + b.hi[2]) / 2, R = w / 2, top = b.hi[1];
        found.push({ key: propKey('bush', x, z), make: () => ({ kind: 'bush', key: propKey('bush', x, z), x, z, y0: 0.03, sources: [], hits: 0, state: 'up', breaks: true,
          parts: [{ c: [x, (0.03 + top) / 2, z], r: R }], hc: top - 0.03, rc: R, radius: R * 0.8, top, colors: ['#4e8a3e', '#5f9a45', '#6fae5a', '#7a5a3a'] }), tris: b.tris });
      }
      for (const b of bridges) {
        // a wooden footbridge (landmarks' city park): long and low; hit along its whole length
        const lx = b.hi[0] - b.lo[0], lz = b.hi[2] - b.lo[2], len = Math.max(lx, lz), wd = Math.min(lx, lz);
        if (len < 0.4 || len > 4 || wd > 0.4 || b.hi[1] > 0.3 || b.tris.length < 24) continue;
        const x = (b.lo[0] + b.hi[0]) / 2, z = (b.lo[2] + b.hi[2]) / 2, along = lx >= lz, top = b.hi[1];
        const n = Math.max(2, Math.ceil(len / wd)), parts = [];
        for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5; parts.push({ c: [x + (along ? t * len : 0), (0.03 + top) / 2, z + (along ? 0 : t * len)], r: wd * 0.6 }); }
        found.push({ key: propKey('bridge', x, z), make: () => ({ kind: 'bridge', key: propKey('bridge', x, z), x, z, y0: 0.03, sources: [], hits: 0, state: 'up', breaks: true,
          parts: parts.map((q) => ({ c: [...q.c], r: q.r })), hc: top - 0.03, rc: wd / 2, radius: len / 2, reach: len / 2 + 0.1, top, along, len, colors: ['#b0814f', '#7a5634', '#9a6d42'] }), tris: b.tris });
      }
      if (trunks.length) {
        // crown candidates: triangles high enough, by cell
        const cells = new Map();
        for (let k = 0; k < n; k++) {
          const c = centroid(k); if (c[1] < 0.06) continue;
          const key = Math.floor(c[0] * 4) + ',' + Math.floor(c[2] * 4);
          (cells.get(key) || cells.set(key, []).get(key)).push(k);
        }
        for (const t of trunks) {
          const w = Math.max(t.hi[0] - t.lo[0], t.hi[2] - t.lo[2]), h = t.hi[1] - t.lo[1];
          if (w < 0.02 || w > 0.07 || h < 0.04 || h > 0.18 || Math.abs(t.lo[1] - 0.025) > 0.012) continue;
          const s = w / 0.03, x = (t.lo[0] + t.hi[0]) / 2, z = (t.lo[2] + t.hi[2]) / 2, y0 = t.lo[1];
          const c1 = [x, y0 + 0.08 * s + 0.055 * s, z], r1 = 0.075 * s * 1.08 + 0.003, c2 = [x + 0.01 * s, y0 + 0.08 * s + 0.13 * s, z - 0.008 * s], r2 = 0.05 * s + 0.003;
          const inS = (v, c, r) => (v[0] - c[0]) ** 2 + (v[1] - c[1]) ** 2 + (v[2] - c[2]) ** 2 <= r * r;
          const crown = [];
          for (let gx = Math.floor(x * 4) - 1; gx <= Math.floor(x * 4) + 1; gx++) for (let gz = Math.floor(z * 4) - 1; gz <= Math.floor(z * 4) + 1; gz++) {
            for (const k of cells.get(gx + ',' + gz) || []) {
              const a = W(k * 3), b = W(k * 3 + 1), c = W(k * 3 + 2);
              if ((inS(a, c1, r1) && inS(b, c1, r1) && inS(c, c1, r1)) || (inS(a, c2, r2) && inS(b, c2, r2) && inS(c, c2, r2))) crown.push(k);
            }
          }
          if (crown.length < 10) continue;
          found.push({ key: propKey('tree', x, z), make: () => ({ kind: 'tree', key: propKey('tree', x, z), x, z, y0, sources: [], hits: 0, state: 'up',
            parts: [{ cyl: true, r: 0.022 * s, y0, y1: y0 + 0.08 * s }, { c: c1, r: r1 }, { c: c2, r: r2 }], hc: c1[1] - y0, rc: r1 * 0.85 }), tris: [...t.tris, ...crown] });
        }
      }
      return found;
    }
    // --- instanced trees on open land ---
    const M4 = appCamera.matrixWorld.constructor, m = new M4();
    for (const trunk of inst) {
      const sib = trunk.parent ? trunk.parent.children.filter((o) => o.isInstancedMesh && o.geometry.parameters && o.geometry.parameters.radius) : [];
      const crown = sib.find((o) => Math.abs(o.geometry.parameters.radius - 0.11) < 1e-4), top = sib.find((o) => Math.abs(o.geometry.parameters.radius - 0.075) < 1e-4);
      trunk.updateWorldMatrix(true, false);
      const orig = (im, i) => {                                  // the matrix before we tipped it over
        const o = im.userData.scOrig || (im.userData.scOrig = []);
        if (!o[i]) { o[i] = new M4(); im.getMatrixAt(i, o[i]); }
        return o[i];
      };
      for (let i = 0; i < trunk.count; i++) {
        m.copy(orig(trunk, i));
        const el = m.elements, s = Math.hypot(el[0], el[1], el[2]), x = el[12], z = el[14];
        const key = propKey('itree', x, z);
        const prop = add(key, () => ({ kind: 'itree', key, x, z, y0: 0, hits: 0, state: 'up',
          parts: [{ cyl: true, r: 0.032 * s, y0: 0, y1: 0.12 * s }, { c: [x, 0.21 * s, z], r: 0.115 * s }, { c: [x + 0.014 * s, 0.32 * s, z - 0.012 * s], r: 0.078 * s }], hc: 0.21 * s, rc: 0.11 * s * 0.85 }));
        prop.inst = [trunk, crown, top].filter(Boolean).map((im) => ({ im, i, m0: orig(im, i) }));
      }
    }
    // --- road lamps: the app's own instanced posts (view.lampPosts: a pole and a head mesh, instance
    // i = lamp i). The other lamps (squares, highways) are merged into bigger meshes, found above.
    const view = window.scCore && typeof window.scCore.view === 'function' ? window.scCore.view() : null;
    const posts = view && view.lampPosts && view.lampPosts.object;
    if (posts) {
      const own = posts.children.filter((c) => c.isInstancedMesh && !c.userData.scDarkHeads);
      const pole = own.find((c) => c.geometry.parameters && c.geometry.parameters.radiusBottom), head = own.find((c) => c !== pole);
      const H = pole && pole.geometry.parameters.height;
      if (pole && H) {
        const origM = (im, i) => {
          const o = im.userData.scOrig || (im.userData.scOrig = []);
          if (!o[i]) { o[i] = new M4(); im.getMatrixAt(i, o[i]); }
          return o[i];
        };
        for (let i = 0; i < pole.count; i++) {
          const el = origM(pole, i).elements;
          if (!el[5]) continue;                                  // knocked flat by a blast (core lampsOut 'fell')
          const x = el[12], z = el[14], y0 = el[13], h = H * Math.hypot(el[4], el[5], el[6]), key = propKey('lamp', x, z);
          const prop = add(key, () => ({ kind: 'lamp', key, x, z, y0, hits: 0, state: 'up',
            parts: [{ cyl: true, r: 0.02, y0, y1: y0 + h }, { c: [x, y0 + h + 0.02, z], r: 0.042 }], hc: h + 0.02, rc: 0.03 }));
          prop.inst = [pole, head].filter((im) => im && i < im.count).map((im) => ({ im, i, m0: origM(im, i) }));
        }
      }
    }
    props.clear();
    for (const [k, p] of next) props.set(k, p);
    // props that already fell before the app rebuilt this part: down again straight away
    for (const [k, f] of fallen) {
      const p = props.get(k); if (!p) continue;
      if (f.gone) {                                              // taken away (the black hole): stays hidden
        p.state = 'gone'; p.copy = null;
        if (p.inst) { const z = new (appCamera.matrixWorld.constructor)().makeScale(0, 0, 0); for (const part of p.inst) { part.im.setMatrixAt(part.i, z); part.im.instanceMatrix.needsUpdate = true; } }
        else if (p.sources) for (const s of p.sources) collapse(s);
        continue;
      }
      p.state = 'down';
      if (p.inst) poseInstanced(p, f.axis, f.angle);
      else if (p.sources) for (const s of p.sources) collapse(s);
    }
    // a burning or burnt crown stays as it was (the app's rebuild brought the original back)
    for (const p of props.values()) {
      if (p.state === 'gone') continue;
      if (p.copy && p.sources) for (const s of p.sources) collapse(s);
      if (p.burnK < 1) { p.parts0 = null; setBurn(p, p.burnK, p.burnA || 0); }
      if (p.fire) burningTrees.add(p);
    }
  }

  // ray against the props: nearest { prop, t }
  function hitProp(o, d, maxT) {
    let best = null;
    const a = d.x * d.x + d.z * d.z;
    for (const p of props.values()) {
      if (p.state !== 'up') continue;
      const ex = o.x - p.x, ez = o.z - p.z;
      if (Math.abs(ex * d.z - ez * d.x) / Math.sqrt(a || 1) > (p.reach || 0.25)) continue;   // nowhere near
      for (const part of p.parts) {
        let t = null;
        if (part.cyl) {
          if (a < 1e-9) continue;
          const b = 2 * (ex * d.x + ez * d.z), c = ex * ex + ez * ez - part.r * part.r, disc = b * b - 4 * a * c;
          if (disc < 0) continue;
          const t0 = (-b - Math.sqrt(disc)) / (2 * a), y = o.y + d.y * t0;
          if (y >= part.y0 && y <= part.y1) t = t0;
        } else {
          const fx = o.x - part.c[0], fy = o.y - part.c[1], fz = o.z - part.c[2];
          const b = fx * d.x + fy * d.y + fz * d.z, c = fx * fx + fy * fy + fz * fz - part.r * part.r, disc = b * b - c;
          if (disc < 0) continue;
          t = -b - Math.sqrt(disc);
        }
        if (t !== null && t > 0 && t < maxT && (!best || t < best.t)) best = { prop: p, t };
      }
    }
    return best;
  }

  const hitsOf = (p) => (p.kind === 'tree' || p.kind === 'itree' ? TREE_HITS : PROP_HITS);
  // the bullet arrived
  function damageProp(p, d, at) {
    if (p.state !== 'up') return;
    p.hits++;
    if (p.breaks) { hitBreakable(p, d, at); return; }
    const l = Math.hypot(d.x, d.z) || 1, axis = [d.z / l, 0, -d.x / l];       // falls away from you
    if (p.kind === 'lamp') for (let k = 0; k < 6; k++) spawn('spark', at.x, at.y, at.z, { vx: rnd(-0.5, 0.5), vy: rnd(0.2, 0.8), vz: rnd(-0.5, 0.5), g: 3, size: 0.004, life: rnd(0.2, 0.5) });
    else for (let k = 0; k < 14; k++) spawn(at.y > p.y0 + p.hc * 0.6 ? 'leaf' : 'wood', at.x, at.y, at.z, { vx: rnd(-0.3, 0.3) - d.x * 0.3, vy: rnd(0, 0.4), vz: rnd(-0.3, 0.3) - d.z * 0.3, g: 1.5, size: rnd(0.005, 0.009), life: rnd(0.8, 1.6), land: true, spin: true });
    startEffects();
    if (!p.inst) detach(p);
    if (p.hits < hitsOf(p)) { p.wobble = { t: 0, axis }; propsBusy(); return; }
    p.state = 'falling';
    p.wobble = null;
    p.fall = { axis, angle: 0.03, w: 0.5, max: Math.acos(Math.min(1, p.rc / p.hc)) };
    sound('crack');
    for (let k = 0; k < 10; k++) spawn(p.kind === 'lamp' ? 'debris' : 'wood', p.x, p.y0 + 0.01, p.z, { vx: rnd(-0.4, 0.4) + d.x * 0.3, vy: rnd(0.2, 0.7), vz: rnd(-0.4, 0.4) + d.z * 0.3, g: 3, size: rnd(0.004, 0.009), life: rnd(1, 2), land: true, spin: true });
    startEffects();
    propsBusy();
  }

  // benches and fountains: chips fly on a hit; PROP_HITS hits (or a blast) and they break apart
  function hitBreakable(p, d, at) {
    const col = () => p.colors[Math.floor(Math.random() * p.colors.length)];
    for (let k = 0; k < 6; k++) spawn('debris', at.x, at.y, at.z, { color: col(), vx: rnd(-0.4, 0.4) - d.x * 0.3, vy: rnd(0.1, 0.6), vz: rnd(-0.4, 0.4) - d.z * 0.3, g: 3, size: rnd(0.004, 0.009), life: rnd(1, 2), land: true, spin: true });
    if (p.kind === 'fountain') for (let k = 0; k < 8; k++) spawn('debris', at.x, at.y, at.z, { color: '#69c3e6', vx: rnd(-0.3, 0.3), vy: rnd(0.3, 0.8), vz: rnd(-0.3, 0.3), g: 3, size: rnd(0.004, 0.008), life: rnd(0.5, 1) });
    if (p.kind === 'bush') for (let k = 0; k < 10; k++) spawn('leaf', at.x, at.y, at.z, { vx: rnd(-0.3, 0.3) - d.x * 0.3, vy: rnd(0, 0.4), vz: rnd(-0.3, 0.3) - d.z * 0.3, g: 1.5, size: rnd(0.005, 0.009), life: rnd(0.8, 1.6), land: true, spin: true });
    startEffects();
    if (p.hits < PROP_HITS) { sound(p.kind === 'bench' || p.kind === 'bridge' || p.kind === 'bush' ? 'thud' : 'glass'); return; }
    p.state = 'down';
    fallen.set(p.key, { broken: true });
    for (const s of p.sources) collapse(s);
    sound('crack');
    try { window.dispatchEvent(new CustomEvent('sc:prop-broken', { detail: { kind: p.kind, x: p.x, z: p.z, radius: p.radius || 0.08 } })); } catch (e) { /* no listeners */ }
    const R = p.radius || 0.08, n = p.kind === 'fountain' ? 34 : p.kind === 'bridge' ? 40 : 14;
    if (p.kind === 'bush') {               // a burst of leaves and a few twigs, settling around it
      for (let k = 0; k < 40; k++) {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R;
        spawn(k % 6 ? 'leaf' : 'wood', p.x + Math.cos(a) * r, rnd(0.04, p.top || 0.1), p.z + Math.sin(a) * r, { vx: Math.cos(a) * rnd(0.2, 0.8) + d.x * 0.4, vy: rnd(0.3, 1), vz: Math.sin(a) * rnd(0.2, 0.8) + d.z * 0.4,
          g: 1.5, size: rnd(0.005, 0.01), life: rnd(10, 20), land: true, spin: true });
      }
      startEffects();
      return;
    }
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R;
      // a bridge's planks come from along its length
      const t = p.kind === 'bridge' ? (Math.random() - 0.5) * p.len : 0, ox = p.kind === 'bridge' ? (p.along ? t : 0) + Math.cos(a) * p.rc : Math.cos(a) * r, oz = p.kind === 'bridge' ? (p.along ? 0 : t) + Math.sin(a) * p.rc : Math.sin(a) * r;
      spawn('debris', p.x + ox, rnd(0.04, (p.top || 0.1)), p.z + oz, { color: col(), vx: Math.cos(a) * rnd(0.2, 0.9) + d.x * 0.4, vy: rnd(0.3, 1.1), vz: Math.sin(a) * rnd(0.2, 0.9) + d.z * 0.4,
        g: 3, size: p.kind === 'fountain' ? rnd(0.015, 0.045) : p.kind === 'bridge' ? rnd(0.012, 0.03) : rnd(0.008, 0.02), life: rnd(15, 25), land: true, spin: true });
    }
    if (p.kind === 'bridge') {             // a splash where it falls into the pond
      for (let k = 0; k < 40; k++) { const t = (Math.random() - 0.5) * p.len * 0.6; spawn('debris', p.x + (p.along ? t : 0), 0.05, p.z + (p.along ? 0 : t), { color: k % 3 ? '#5aa9d0' : '#d6eef8', vx: rnd(-0.4, 0.4), vy: rnd(0.5, 1.4), vz: rnd(-0.4, 0.4), g: 3, size: rnd(0.005, 0.012), life: rnd(0.6, 1.2) }); }
    }
    if (p.kind === 'fountain') {
      sound('glass');
      for (let k = 0; k < 60; k++) {   // the water bursts out
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R;
        spawn('debris', p.x + Math.cos(a) * r * 0.5, 0.1, p.z + Math.sin(a) * r * 0.5, { color: k % 3 ? '#69c3e6' : '#bfe6ff', vx: Math.cos(a) * rnd(0.2, 1), vy: rnd(0.6, 1.8), vz: Math.sin(a) * rnd(0.2, 1), g: 3, size: rnd(0.005, 0.012), life: rnd(0.8, 1.6) });
      }
      for (let k = 0; k < 10; k++) spawn('dust', p.x + rnd(-R, R) * 0.6, 0.12, p.z + rnd(-R, R) * 0.6, { fade: true, color: k % 2 ? '#e8f4fa' : '#cfc6b6', vx: rnd(-0.2, 0.2), vy: rnd(0.1, 0.3), vz: rnd(-0.2, 0.2), rise: 0.05, size: rnd(0.08, 0.14), grow: 3, life: rnd(2, 4), alpha: 0.6 });
    }
    startEffects();
  }

  // cut a merged prop out of its mesh(es) into a mesh of its own, pivoting at its foot
  function detach(p) {
    if (p.copy || !p.sources || !p.sources.length) return;
    const src = p.sources.find((s) => s.shown) || p.sources[0], mesh = src.mesh, g = mesh.geometry;
    const e = mesh.matrixWorld.elements, has = (n) => !!g.attributes[n];
    const P = [], N = [], Cc = [], U = [];
    for (const k of src.tris) for (let v = k * 3; v < k * 3 + 3; v++) {
      const x = g.attributes.position.getX(v), y = g.attributes.position.getY(v), z = g.attributes.position.getZ(v);
      P.push(e[0] * x + e[4] * y + e[8] * z + e[12] - p.x, e[1] * x + e[5] * y + e[9] * z + e[13] - p.y0, e[2] * x + e[6] * y + e[10] * z + e[14] - p.z);
      if (has('normal')) { const nx = g.attributes.normal.getX(v), ny = g.attributes.normal.getY(v), nz = g.attributes.normal.getZ(v); N.push(e[0] * nx + e[4] * ny + e[8] * nz, e[1] * nx + e[5] * ny + e[9] * nz, e[2] * nx + e[6] * ny + e[10] * nz); }
      Cc.push(g.attributes.color.getX(v), g.attributes.color.getY(v), g.attributes.color.getZ(v));
      if (has('uv')) U.push(g.attributes.uv.getX(v), g.attributes.uv.getY(v));
    }
    const geo = new Geometry();
    geo.setAttribute('position', new Attr(new Float32Array(P), 3));
    if (N.length) geo.setAttribute('normal', new Attr(new Float32Array(N), 3));
    geo.setAttribute('color', new Attr(new Float32Array(Cc), 3));
    if (U.length) geo.setAttribute('uv', new Attr(new Float32Array(U), 2));
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const copy = new MeshClass(geo, mat);
    copy.userData.scProp = true; copy.castShadow = copy.receiveShadow = true; copy.frustumCulled = false;
    copy.position.set(p.x, p.y0, p.z);
    appScene.add(copy);
    p.copy = copy;
    for (const s of p.sources) collapse(s);
  }
  // a prop leaves the city in one piece (the black hole takes it): a copy that another script moves,
  // pivot at its foot; the original hidden (instances: a zero matrix; merged: squeezed away)
  function takeProp(p) {
    if (!p || p.state !== 'up' || !appScene) return null;
    const K = window.scCore && window.scCore.classes && window.scCore.classes();
    let obj = null;
    if (p.inst && K && K.Object3D) {
      const M4 = appCamera.matrixWorld.constructor;
      obj = new K.Object3D();
      obj.position.set(p.x, p.y0, p.z);
      const back = new M4().makeTranslation(-p.x, -p.y0, -p.z), zero = new M4().makeScale(0, 0, 0);
      for (const part of p.inst) {
        part.im.updateWorldMatrix(true, false);
        let mat = part.im.material;
        if (part.im.instanceColor && mat && mat.color) {           // its own colour (instanced trees have one each)
          mat = mat.clone(); part.im.getColorAt(part.i, mat.color);
        }
        const m = new MeshClass(part.im.geometry, mat);
        m.matrixAutoUpdate = false;
        m.matrix.multiplyMatrices(part.im.matrixWorld, part.m0).premultiply(back);
        m.castShadow = true; m.userData.scProp = true;
        obj.add(m);
        part.im.setMatrixAt(part.i, zero); part.im.instanceMatrix.needsUpdate = true;
      }
      appScene.add(obj);
    } else if (p.sources && p.sources.length) {
      detach(p);
      obj = p.copy; p.copy = null;
    }
    if (!obj) return null;
    obj.userData.scProp = true;
    p.state = 'gone'; p.wobble = null;
    fallen.set(p.key, { gone: true });
    if (p.kind === 'lamp') lampOut(p);
    return { obj, kind: p.kind, x: p.x, z: p.z, y0: p.y0, h: p.hc || 0.1 };
  }
  // hide a prop's triangles in a merged mesh (squeezed to a point)
  function collapse(s) {
    const pos = s.mesh.geometry.attributes.position;
    let lo = Infinity, hi = -1;
    for (const k of s.tris) {
      const i = k * 3, x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3, z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      for (let v = i; v < i + 3; v++) pos.setXYZ(v, x, y, z);
      lo = Math.min(lo, i); hi = Math.max(hi, i + 3);
    }
    if (hi < 0) return;
    if (pos.addUpdateRange) { pos.addUpdateRange(lo * 3, (hi - lo) * 3); }
    pos.needsUpdate = true;
  }

  function poseInstanced(p, axis, angle) {
    const M4 = appCamera.matrixWorld.constructor, V3 = cam.position.constructor;
    p.poseAxis = axis; p.poseAngle = angle;
    const R = new M4().makeRotationAxis(new V3(axis[0], axis[1], axis[2]), angle);
    const P = new M4().makeTranslation(p.x, p.y0, p.z).multiply(R).multiply(new M4().makeTranslation(-p.x, -p.y0, -p.z));
    // a burning crown (instances after the trunk) is shrunk towards the top of the trunk first
    const k = p.burnK < 1 ? p.burnK : 1, base = k < 1 ? crownBase(p) : null;
    const S = base ? new M4().makeTranslation(base[0], base[1], base[2]).multiply(new M4().makeScale(k, k, k)).multiply(new M4().makeTranslation(-base[0], -base[1], -base[2])) : null;
    p.inst.forEach((part, j) => {
      const m = new M4().multiplyMatrices(P, S && j > 0 ? new M4().multiplyMatrices(S, part.m0) : part.m0);
      part.im.setMatrixAt(part.i, m); part.im.instanceMatrix.needsUpdate = true;
    });
  }
  function pose(p, axis, angle) {
    if (p.inst) poseInstanced(p, axis, angle);
    else if (p.copy) p.copy.quaternion.setFromAxisAngle(new (cam.position.constructor)(axis[0], axis[1], axis[2]), angle);
  }

  // ---------- trees on fire, trees blown apart ----------
  // A tree on fire (the flamethrower, an explosion close by, a petrol pump): flames and black smoke
  // out of its crown for TREE_BURN s while the crown blackens and shrinks towards the top of the
  // trunk (to TREE_BURN_LEFT); its hit spheres shrink with it. It stays standing (shoot it down).
  // Instanced trees: the crown instances get a scale in their pose (poseInstanced) and a darker
  // instance colour; merged trees are cut out (detach) and their crown vertices moved and darkened.
  const burningTrees = new Set();
  const crownBase = (p) => { const t = (p.parts0 || p.parts).find((q) => q.cyl); return [p.x, t ? t.y1 : p.y0 + 0.08, p.z]; };
  function igniteProp(p) {
    if (!p || (p.kind !== 'tree' && p.kind !== 'itree') || p.state === 'gone' || p.fire || p.burnt || !appScene) return false;
    p.fire = { t: 0, fireAt: 0, smokeAt: 0 };
    if (!p.inst) detach(p);
    burningTrees.add(p);
    startEffects();
    return true;
  }
  function setBurn(p, k, a) {
    p.burnK = k; p.burnA = a;
    if (!p.parts0) p.parts0 = p.parts.map((q) => ({ ...q, c: q.c && q.c.slice() }));
    const b = crownBase(p);
    p.parts = p.parts0.map((q) => (q.c ? { c: [b[0] + (q.c[0] - b[0]) * k, b[1] + (q.c[1] - b[1]) * k, b[2] + (q.c[2] - b[2]) * k], r: q.r * k } : q));
    const C = findColorClass(); if (!C) return;
    const ch = new C(TREE_CHAR);
    if (p.inst) {
      poseInstanced(p, p.poseAxis || [1, 0, 0], p.poseAngle || 0);
      p.inst.forEach((part, j) => {
        if (j === 0 || !part.im.instanceColor) return;
        if (!part.c0) { part.c0 = new C(); part.im.getColorAt(part.i, part.c0); }
        part.im.setColorAt(part.i, part.c0.clone().lerp(ch, a)); part.im.instanceColor.needsUpdate = true;
      });
    } else if (p.copy) {
      const g = p.copy.geometry, pos = g.attributes.position, col = g.attributes.color;
      if (!p.burnGeo || p.burnGeo.g !== g) {
        const top = b[1] - p.y0 + 0.001, idx = [];
        for (let i = 0; i < pos.count; i++) if (pos.getY(i) > top) idx.push(i);
        p.burnGeo = { g, idx, orig: Float32Array.from(pos.array), col0: Float32Array.from(col.array), top: top - 0.001 };
      }
      const G = p.burnGeo, o = G.orig, c0 = G.col0;
      for (const i of G.idx) {
        pos.setXYZ(i, o[i * 3] * k, G.top + (o[i * 3 + 1] - G.top) * k, o[i * 3 + 2] * k);
        col.setXYZ(i, c0[i * 3] + (ch.r - c0[i * 3]) * a, c0[i * 3 + 1] + (ch.g - c0[i * 3 + 1]) * a, c0[i * 3 + 2] + (ch.b - c0[i * 3 + 2]) * a);
      }
      pos.needsUpdate = true; col.needsUpdate = true;
      g.computeBoundingSphere && g.computeBoundingSphere();
    }
  }
  // where a point of the tree is now (it may be falling or down: turned about its foot)
  function treePoint(p, x, y, z) {
    const ax = p.poseAxis || (p.fall && p.fall.axis), ang = p.inst ? (p.poseAngle || 0) : (p.fall ? p.fall.angle : 0);
    if (!ax || !ang) return [x, y, z];
    const vx = x - p.x, vy = y - p.y0, vz = z - p.z, c = Math.cos(ang), s = Math.sin(ang), [kx, ky, kz] = ax, d = kx * vx + ky * vy + kz * vz;
    const cx = ky * vz - kz * vy, cy = kz * vx - kx * vz, cz = kx * vy - ky * vx;
    return [p.x + vx * c + cx * s + kx * d * (1 - c), p.y0 + vy * c + cy * s + ky * d * (1 - c), p.z + vz * c + cz * s + kz * d * (1 - c)];
  }
  function stepTrees(dt) {
    for (const p of burningTrees) {
      const f = p.fire;
      if (!f || p.state === 'gone') { burningTrees.delete(p); continue; }
      f.t += dt;
      const a = Math.min(1, f.t / TREE_BURN), e = 1 - (1 - a) * (1 - a);
      setBurn(p, 1 - (1 - TREE_BURN_LEFT) * e, Math.min(1, a * 1.4));
      const crowns = p.parts.filter((q) => q.c);
      if (dt > 0 && crowns.length && a < 0.92) {
        const fierce = Math.sin(Math.min(1, a * 3) * Math.PI / 2) * (1 - a * 0.7);   // flares up, then dies down
        f.fireAt -= dt; f.smokeAt -= dt;
        while (f.fireAt <= 0) {
          f.fireAt += 0.03 / Math.max(0.15, fierce);
          const q = pick(crowns), ca = Math.random() * Math.PI * 2, cr = q.r * Math.sqrt(Math.random()) * 0.9, h = rnd(-0.5, 0.7) * q.r;
          const [px, py, pz] = treePoint(p, q.c[0] + Math.cos(ca) * cr, q.c[1] + h, q.c[2] + Math.sin(ca) * cr);
          spawn('fire', px, py, pz, { vy: rnd(0.2, 0.45), vx: rnd(-0.04, 0.04), vz: rnd(-0.04, 0.04), size: rnd(0.02, 0.045) * (0.6 + q.r * 4), life: rnd(0.35, 0.7) });
        }
        while (f.smokeAt <= 0) {
          f.smokeAt += 0.12 / Math.max(0.2, fierce);
          const q = crowns[0], [px, py, pz] = treePoint(p, q.c[0], q.c[1] + q.r, q.c[2]);
          blackSmoke(px + rnd(-0.03, 0.03), py, pz + rnd(-0.03, 0.03), { vy: rnd(0.3, 0.5), rise: rnd(0.3, 0.5), vx: rnd(-0.03, 0.03), vz: rnd(-0.03, 0.03), size: rnd(0.04, 0.07), life: rnd(3, 5), alpha: 0.8 });
        }
        if (Math.random() < dt * 3 * fierce) { const q = pick(crowns), [px, py, pz] = treePoint(p, q.c[0], q.c[1], q.c[2]); spawn('spark', px, py, pz, { vx: rnd(-0.3, 0.3), vy: rnd(0.3, 0.8), vz: rnd(-0.3, 0.3), g: 1, size: 0.004, life: rnd(0.5, 1.2) }); }
      }
      if (f.t >= TREE_BURN) { p.fire = null; p.burnt = true; burningTrees.delete(p); }
    }
    return burningTrees.size > 0;
  }
  // blown apart by an explosion right next to it: the whole tree goes in a storm of leaves, twigs
  // and splinters (TREE_BURST leaves, flying away from the blast and fluttering down for a long time)
  let burstBudget = Infinity;
  function burstTree(p, bx, by, bz) {
    if (!p || p.state === 'gone' || !appScene) return false;
    const core = window.scCore, crowns = (p.parts || []).filter((q) => q.c).map((q) => ({ r: q.r, c: treePoint(p, q.c[0], q.c[1], q.c[2]) }));
    hideProp(p);
    if (!core || !core.bits) return true;
    const det = core.detail ? Math.sqrt(core.detail().factor || 1) : 1, n = Math.max(40, Math.min(burstBudget, Math.round(TREE_BURST * Math.min(2, det) * (p.burnK < 1 ? p.burnK : 1))));
    burstBudget = Math.max(0, burstBudget - n);
    for (let k = 0; k < n; k++) {
      const q = crowns.length ? pick(crowns) : { c: [p.x, p.y0 + 0.15, p.z], r: 0.08 };
      const ca = Math.random() * Math.PI * 2, cr = q.r * Math.cbrt(Math.random()), h = rnd(-0.7, 0.9);
      const px = q.c[0] + Math.cos(ca) * cr, py = q.c[1] + h * q.r, pz = q.c[2] + Math.sin(ca) * cr;
      let ux = px - bx, uy = py - by, uz = pz - bz; const l = Math.hypot(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l;
      const sp = rnd(0.4, 2.6), twig = k % 11 === 0;
      core.bits(px, py, pz, { color: pick(twig ? PALETTE.wood : p.burnt ? ['#2a2420', '#3b3128', '#4a3a2c'] : PALETTE.leaf), vx: ux * sp + rnd(-0.3, 0.3), vy: Math.max(0, uy) * sp + rnd(0.3, 1.4), vz: uz * sp + rnd(-0.3, 0.3),
        size: twig ? rnd(0.004, 0.009) : rnd(0.004, 0.01), flat: twig ? 1 : 5, flutter: twig ? 0 : 0.9, drag: twig ? 0.6 : 2.4, g: twig ? 3 : 1.1, life: rnd(6, 14), spin: rnd(3, 10), hold: 0.9 });
    }
    for (let k = 0; k < 24; k++) {                                // splinters of the trunk
      const a = Math.random() * Math.PI * 2, sp = rnd(0.4, 1.4);
      spawn('wood', p.x, p.y0 + rnd(0.01, 0.06), p.z, { vx: Math.cos(a) * sp, vy: rnd(0.4, 1.2), vz: Math.sin(a) * sp, g: 3, size: rnd(0.005, 0.012), life: rnd(2, 4), land: true, spin: true });
    }
    sound('crack');
    startEffects();
    return true;
  }
  // a prop taken out of the city for good (blown apart): hidden, and stays hidden after a rebuild
  function hideProp(p) {
    p.state = 'gone'; p.wobble = null; p.fire = null; burningTrees.delete(p);
    fallen.set(p.key, { gone: true });
    if (p.inst) { const z = new (appCamera.matrixWorld.constructor)().makeScale(0, 0, 0); for (const part of p.inst) { part.im.setMatrixAt(part.i, z); part.im.instanceMatrix.needsUpdate = true; } }
    if (p.copy) { p.copy.removeFromParent(); p.copy = null; }
    if (p.sources) for (const s of p.sources) collapse(s);
    if (p.kind === 'lamp') lampOut(p);
  }

  // falling and shaking props move on their own clock (also when you stop walking)
  let propsOn = false, propsLast = 0;
  function propsBusy() { if (!propsOn) { propsOn = true; propsLast = 0; requestAnimationFrame(stepProps); } }
  function stepProps(t) {
    const dt = Math.min(0.05, propsLast ? (t - propsLast) / 1000 : 0); propsLast = t;
    let busy = false;
    for (const p of props.values()) {
      if (p.wobble) {
        const w = p.wobble; w.t += dt;
        pose(p, w.axis, 0.07 * Math.sin(w.t * 26) * Math.exp(-w.t * 5));
        if (w.t > 1.2) { pose(p, w.axis, 0); p.wobble = null; } else busy = true;
      }
      if (p.state === 'falling') {
        const f = p.fall;
        f.w += 14 * Math.sin(f.angle + 0.05) * dt;            // tipping over speeds up
        f.angle += f.w * dt;
        if (f.angle >= f.max) {
          f.angle = f.max;
          if (f.w > 0.6) {                                      // hits the ground: small bounce
            if (!f.bounced) { f.bounced = true; landEffects(p, f); }
            f.w = -f.w * 0.22;
          } else { p.state = 'down'; fallen.set(p.key, { axis: f.axis, angle: f.max }); }
        }
        pose(p, f.axis, f.angle);
        if (p.state === 'falling') busy = true;
      }
    }
    if (busy) requestAnimationFrame(stepProps); else propsOn = false;
  }
  // a lamp that went down: its light goes out (glow, light pool, lit head – the core's lampsOut)
  function lampOut(p) {
    try {
      const c = window.scCore, v = c && typeof c.view === 'function' && c.view();
      if (!v || !Array.isArray(v.lamps) || typeof c.lampsOut !== 'function') return;
      const l = v.lamps.find((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.06);
      if (l) c.lampsOut(l.lightX, l.lightZ, 0.001);
    } catch (e) { /* no core lights: fine */ }
  }
  function landEffects(p, f) {
    // where the top lands: the point straight above the foot, turned by the fall (axis × up)
    const h = p.hc, a = f.angle, tx = p.x - f.axis[2] * Math.sin(a) * h, tz = p.z + f.axis[0] * Math.sin(a) * h;
    if (p.kind === 'lamp') { lampOut(p); sound('glass'); for (let k = 0; k < 12; k++) spawn('glass', tx, 0.06, tz, { vx: rnd(-0.6, 0.6), vy: rnd(0.2, 0.9), vz: rnd(-0.6, 0.6), g: 3, size: rnd(0.003, 0.007), life: rnd(1.5, 3), land: true, spin: true }); }
    else { sound('thud'); for (let k = 0; k < 10; k++) spawn('leaf', tx, 0.08, tz, { vx: rnd(-0.4, 0.4), vy: rnd(0.1, 0.5), vz: rnd(-0.4, 0.4), g: 1.2, size: rnd(0.005, 0.01), life: rnd(1.5, 3), land: true, spin: true }); }
    startEffects();
  }

  let audio = null;
  // noise bursts: [seconds, shape along it (x 0…1)], made once (the core's noise(): kept per key,
  // built at the first click) instead of at every shot
  const NOISE = {
    mg: [0.06, (x) => (1 - x) ** 2],
    shot: [0.12, (x) => (1 - x) ** 3],
    rocket: [0.7, (x) => (x < 0.05 ? 1 : (1 - x) ** 1.5 * 0.6)],
    crack: [0.25, (x) => (1 - x) ** 4 * (Math.random() < 0.02 ? 3 : 1)],
    glass: [0.4, (x) => (1 - x) ** 2],
    boom: [1.6, (x) => (1 - x) ** 2.5],
    ak: [0.22, (x) => (x < 0.03 ? 1 : (1 - x) ** 3.5)],
    click: [0.035, (x) => (1 - x) ** 5],
  };
  // the AK's reload: metal clicks, [filter frequency, gain, delay in s] each
  const CLICKS = {
    magout: [[2300, 0.3, 0], [1500, 0.22, 0.045]],
    magin: [[850, 0.6, 0], [1700, 0.4, 0.05]],
    rack: [[1300, 0.5, 0], [650, 0.35, 0.07]],
    rackfwd: [[1900, 0.6, 0], [1000, 0.45, 0.025]],
  };
  const noiseCache = new Map();
  function noiseBuf(a, kind) {
    const [len, shape] = NOISE[kind], c = window.scCore;
    if (c && c.noise) return c.noise('walk-' + kind, len, shape);
    let b = noiseCache.get(kind);
    if (!b) {
      b = a.createBuffer(1, Math.floor(a.sampleRate * len), a.sampleRate);
      const ch = b.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * shape(i / ch.length);
      noiseCache.set(kind, b);
    }
    return b;
  }
  whenCore((c) => c.onAudio && c.onAudio(() => { for (const k of Object.keys(NOISE)) c.noise('walk-' + k, NOISE[k][0], NOISE[k][1]); }));
  function sound(kind) {
    if (!SOUND) return;
    try {
      audio = audio || (window.scCore && window.scCore.audio ? window.scCore.audio() : new AudioContext());
      const a = audio, t = a.currentTime, g = a.createGain();
      g.connect(out(a));
      if (CLICKS[kind]) {
        const buf = noiseBuf(a, 'click');
        for (const [fq, gain, delay] of CLICKS[kind]) {
          const src = a.createBufferSource(), f = a.createBiquadFilter(), cg = a.createGain();
          f.type = 'bandpass'; f.frequency.value = fq; f.Q.value = 4;
          src.buffer = buf; src.connect(f); f.connect(cg); cg.connect(g);
          cg.gain.setValueAtTime(gain * 2.2, t + delay);
          src.start(t + delay);
        }
      } else if (kind === 'ak') {
        // a hard crack with a low thump under it: heavier than the pistol, slower than the minigun
        const buf = noiseBuf(a, 'ak');
        const src = a.createBufferSource(), f = a.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(500, t + 0.2);
        src.buffer = buf; src.connect(f); f.connect(g);
        g.gain.setValueAtTime(0.6, t);
        src.start(t);
        const osc = a.createOscillator(), og = a.createGain();
        osc.type = 'sine'; osc.frequency.setValueAtTime(130, t); osc.frequency.exponentialRampToValueAtTime(40, t + 0.12);
        og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        osc.connect(og); og.connect(g); osc.start(t); osc.stop(t + 0.16);
      } else if (kind === 'mg') {
        // shorter, deeper crack; quieter, as there are twenty a second
        const buf = noiseBuf(a, 'mg');
        const src = a.createBufferSource(), f = a.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.7;
        src.buffer = buf; src.connect(f); f.connect(g);
        g.gain.setValueAtTime(0.28, t);
        src.start(t);
      } else if (kind === 'shot') {
        // short noise burst: a toy "pop"
        const buf = noiseBuf(a, 'shot');
        const src = a.createBufferSource(), f = a.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 0.8;
        src.buffer = buf; src.connect(f); f.connect(g);
        g.gain.setValueAtTime(0.5, t);
        src.start(t);
      } else if (kind === 'rocket') {
        // launch: a thump and a rushing hiss
        const len = NOISE.rocket[0], buf = noiseBuf(a, 'rocket');
        const src = a.createBufferSource(), f = a.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2400, t + len); f.Q.value = 0.6;
        src.buffer = buf; src.connect(f); f.connect(g);
        g.gain.setValueAtTime(0.6, t);
        src.start(t);
      } else if (kind === 'crack' || kind === 'glass') {
        // wood snapping / a lamp's glass breaking: a short bright noise burst
        const buf = noiseBuf(a, kind);
        const src = a.createBufferSource(), f = a.createBiquadFilter();
        f.type = kind === 'crack' ? 'bandpass' : 'highpass'; f.frequency.value = kind === 'crack' ? 900 : 3000;
        src.buffer = buf; src.connect(f); f.connect(g);
        g.gain.setValueAtTime(kind === 'crack' ? 0.6 : 0.35, t);
        src.start(t);
      } else if (kind === 'boom') {
        // explosion: long low noise burst
        const len = NOISE.boom[0], buf = noiseBuf(a, 'boom');
        const src = a.createBufferSource(), f = a.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(120, t + len);
        src.buffer = buf; src.connect(f); f.connect(g);
        g.gain.setValueAtTime(0.9, t);
        src.start(t);
      } else {
        // soft thud of someone falling over
        const osc = a.createOscillator();
        osc.type = 'sine'; osc.frequency.setValueAtTime(140, t); osc.frequency.exponentialRampToValueAtTime(55, t + 0.18);
        g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(g); osc.start(t); osc.stop(t + 0.25);
      }
    } catch {}
  }

  function look(dx, dy) {
    if (driver) { driverLook.x += dx; driverLook.y += dy; return; }
    gunMotion.lookX += dx; gunMotion.lookY += dy;
    yaw -= dx * LOOK_SENSITIVITY;
    if (!topDown) pitch = Math.max(-1.4, Math.min(1.4, pitch - dy * LOOK_SENSITIVITY));   // top-down: the mouse only turns the map
  }

  // Top-down flight (V): straight down over the city, WASD flies (faster the higher you are),
  // the mouse turns, R/F up and down. V again: back to looking ahead, at the same height
  // (F takes you down to the street).
  function setTopDown(on) {
    if (driver || on === topDown) return;
    topDown = !!on;
    if (topDown) { eye = Math.max(eye, TOP_DOWN_HEIGHT); pitch = -Math.PI / 2 + 1e-4; flash(`Bovenaanzicht · ${Math.round(eye * 20)} m`, 1500); }
    else { pitch = -0.5; flash('Vooruit kijken', 1200); }
  }

  // ---------- 6. on-screen UI ----------
  // A status bar at the bottom like an old shooter (weapon, health, face, weapon slots, FTE bespaard) and a
  // help screen with every key, shown and hidden with I. Health comes from another script
  // (scWalk.setHealth, the cops); without one it stays at 100 %.
  const FACE = `<svg viewBox="0 0 40 46"><path class="skin" d="M8 6 13 2h14l5 4 3 10v12l-3 9-6 6h-12l-6-6-3-9V16z"/><path class="hair" d="M8 6 13 2h14l5 4 1 6-5-3-8 2-8-2-5 3z"/>
    <g class="eyes"><rect x="11" y="16" width="7" height="4"/><rect x="22" y="16" width="7" height="4"/><rect class="pupil" x="13" y="16.5" width="3" height="3"/><rect class="pupil" x="24" y="16.5" width="3" height="3"/></g>
    <g class="x"><path d="M11 15l6 6M17 15l-6 6M23 15l6 6M29 15l-6 6"/></g>
    <path class="brow" d="M10 14l8 1M22 15l8-1"/><path class="nose" d="M19 20v6h3"/>
    <path class="m-ok" d="M14 33q6 4 12 0"/><path class="m-hurt" d="M14 34h12"/><path class="m-bad" d="M14 35q6-4 12 0"/><rect class="m-ouch" x="15" y="31" width="10" height="6" rx="2"/>
    <g class="blood"><path d="M9 22c2 3 0 8 2 12M30 9c-1 3 1 5 0 8"/><circle cx="31" cy="29" r="1.6"/></g></svg>`;
  // ---------- radar: enemies near you (other scripts add them: addRadar(fn → [{ x, z, kind }])) ----------
  // kind 'cop' / 'enemy' red, 'car' blue. Up is where you look. Further than RADAR_RANGE: an arrow on
  // the edge of the screen pointing to each (up to RADAR_ARROWS), bigger and brighter the closer.
  const radarSources = [];
  let radarAt = 0, radarCv = null, arrowCv = null;
  function radarBlips() {
    const out = [];
    for (const fn of radarSources) { try { const l = fn(); if (Array.isArray(l)) for (const b of l) if (b && Number.isFinite(b.x) && Number.isFinite(b.z)) out.push(b); } catch (e) { /* a source failing: skipped */ } }
    return out;
  }
  function drawRadar() {
    if (!ui || !radarCv) return;
    const blips = radarSources.length ? radarBlips() : [];
    const show = radarSources.length > 0;
    radarCv.style.display = show ? '' : 'none';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // the radar
    const S = RADAR_SIZE, g = radarCv.getContext('2d');
    if (radarCv.width !== S * dpr) { radarCv.width = radarCv.height = S * dpr; radarCv.style.width = radarCv.style.height = S + 'px'; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, S, S);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw), c = S / 2, R = S / 2 - 3, k = R / RADAR_RANGE;
    const rel = (b) => { const dx = b.x - pos.x, dz = b.z - pos.z; return { side: dx * rx + dz * rz, fwd: dx * fx + dz * fz, d: Math.hypot(dx, dz) }; };
    const col = (b) => (b.kind === 'car' ? '#4aa3ff' : '#ff3b30');
    if (show) {
      g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.fillStyle = 'rgba(12,20,14,.62)'; g.fill();
      g.lineWidth = 2; g.strokeStyle = 'rgba(120,255,150,.55)'; g.stroke();
      g.lineWidth = 1; g.strokeStyle = 'rgba(120,255,150,.22)';
      for (const f of [1 / 3, 2 / 3]) { g.beginPath(); g.arc(c, c, R * f, 0, Math.PI * 2); g.stroke(); }
      g.beginPath(); g.moveTo(c, c - R); g.lineTo(c, c + R); g.moveTo(c - R, c); g.lineTo(c + R, c); g.stroke();
      // your field of view
      g.beginPath(); g.moveTo(c, c); g.arc(c, c, R, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fillStyle = 'rgba(120,255,150,.08)'; g.fill();
      // the sweep
      const a = (performance.now() / 1000) * 2.4 % (Math.PI * 2);
      g.beginPath(); g.moveTo(c, c); g.arc(c, c, R, a - 0.5, a); g.closePath(); g.fillStyle = 'rgba(120,255,150,.13)'; g.fill();
      for (const b of blips) {
        const p = rel(b);
        if (p.d > RADAR_RANGE) continue;
        const x = c + p.side * k, y = c - p.fwd * k;
        g.beginPath();
        if (b.kind === 'car') g.rect(x - 4, y - 4, 8, 8); else g.arc(x, y, 4, 0, Math.PI * 2);
        g.fillStyle = col(b); g.shadowColor = col(b); g.shadowBlur = 6; g.fill(); g.shadowBlur = 0;
      }
      g.beginPath(); g.moveTo(c, c - 7); g.lineTo(c - 5, c + 5); g.lineTo(c + 5, c + 5); g.closePath(); g.fillStyle = '#fff'; g.fill();   // you
    }
    // arrows on the edge for those further away
    const W2 = window.innerWidth, H2 = window.innerHeight;
    if (arrowCv.width !== Math.round(W2 * dpr) || arrowCv.height !== Math.round(H2 * dpr)) { arrowCv.width = Math.round(W2 * dpr); arrowCv.height = Math.round(H2 * dpr); }
    const a2 = arrowCv.getContext('2d');
    a2.setTransform(dpr, 0, 0, dpr, 0, 0); a2.clearRect(0, 0, W2, H2);
    if (!show) return;
    const top = 26, bottom = H2 - 140, left = 26, right = W2 - 26, cx = W2 / 2, cy = (top + bottom) / 2;
    for (const b of blips) {
      const p = rel(b);
      if (p.d <= RADAR_RANGE || p.d > RADAR_ARROWS) continue;
      const ang = Math.atan2(p.side, p.fwd), dx = Math.sin(ang), dy = -Math.cos(ang);
      const t = Math.min(dx > 0 ? (right - cx) / dx : dx < 0 ? (left - cx) / dx : Infinity, dy > 0 ? (bottom - cy) / dy : dy < 0 ? (top - cy) / dy : Infinity);
      const x = cx + dx * t, y = cy + dy * t, near = 1 - (p.d - RADAR_RANGE) / (RADAR_ARROWS - RADAR_RANGE), sz = 9 + 7 * near;
      a2.save(); a2.translate(x, y); a2.rotate(ang);
      a2.beginPath(); a2.moveTo(0, -sz); a2.lineTo(sz * 0.75, sz * 0.55); a2.lineTo(0, sz * 0.2); a2.lineTo(-sz * 0.75, sz * 0.55); a2.closePath();
      a2.globalAlpha = 0.45 + 0.5 * near; a2.fillStyle = col(b); a2.fill(); a2.lineWidth = 1.5; a2.strokeStyle = 'rgba(0,0,0,.7)'; a2.stroke();
      a2.restore();
    }
  }
  function showUi(on) {
    if (!ui) {
      ui = document.createElement('div');
      ui.id = 'sc-walk-ui';
      ui.innerHTML = `
        <style>
          #sc-walk-ui{position:fixed;inset:0;pointer-events:none;z-index:9999;font:600 14px/1.4 system-ui,sans-serif;color:#fff}
          html.sc-walking #sc-bodycount{display:none!important}
          #sc-walk-ui .radar{position:absolute;left:16px;top:16px;border-radius:50%;box-shadow:0 2px 10px rgba(0,0,0,.45)}
          #sc-walk-ui .arrows{position:absolute;inset:0;width:100%;height:100%}
          #sc-walk-ui .cross{position:absolute;left:50%;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;opacity:.8}
          #sc-walk-ui.fire .cross{animation:sc-kick .15s ease-out}
          @keyframes sc-kick{0%{transform:scale(1.8);opacity:1}100%{transform:scale(1);opacity:.8}}
          #sc-walk-ui .cross:before,#sc-walk-ui .cross:after{content:"";position:absolute;background:#fff;box-shadow:0 0 2px #000}
          #sc-walk-ui .cross:before{left:6px;top:0;width:2px;height:14px}
          #sc-walk-ui .cross:after{top:6px;left:0;height:2px;width:14px}
          #sc-walk-ui .stop{position:absolute;right:16px;top:16px;pointer-events:auto;border:0;border-radius:10px;padding:8px 14px;font:inherit;background:#fff;color:#223;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.3)}
          #sc-walk-ui .sc-note{position:absolute;left:50%;top:calc(50% + 22px);transform:translateX(-50%);white-space:nowrap;font:500 11px/1.3 system-ui,sans-serif;color:rgba(255,255,255,.9);background:rgba(20,30,45,.3);padding:1px 6px;border-radius:4px;text-shadow:0 1px 1px rgba(0,0,0,.6);opacity:0;transition:opacity .4s}
          #sc-walk-ui .pad{position:absolute;left:24px;bottom:130px;width:120px;height:120px;border-radius:50%;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.5);pointer-events:auto;touch-action:none;display:none}
          #sc-walk-ui .pad i{position:absolute;left:50%;top:50%;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;background:rgba(255,255,255,.7)}
          #sc-walk-ui.touch .pad{display:block}
          #sc-walk-ui .bar{position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:min(100vw,1180px);height:104px;display:flex;gap:5px;padding:6px;box-sizing:border-box;
            background:repeating-linear-gradient(45deg,#4b4740 0 3px,#433f39 3px 6px),#47433c;border-top:3px solid #6d675d;box-shadow:0 -2px 10px rgba(0,0,0,.5);
            font:600 15px/1 Bahnschrift,'DIN Alternate','DIN Condensed','Roboto Condensed','Segoe UI',system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#c9c2b4}
          #sc-walk-ui .bar .lbl{white-space:nowrap}
          #sc-walk-ui .bar>div{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:0 10px;
            background:#2e2b27;border:2px solid;border-color:#1c1a17 #6d675d #6d675d #1c1a17;min-width:0}
          #sc-walk-ui .bar .big{font-size:50px;font-weight:700;line-height:1;color:#d2241b;text-shadow:2px 2px 0 #000,0 0 6px rgba(255,40,20,.35);letter-spacing:.02em;font-variant-numeric:tabular-nums;white-space:nowrap}
          #sc-walk-ui .bar .wpn{flex:1.6}#sc-walk-ui .bar .wpn .big{font-size:30px;color:#e8c33a;text-shadow:2px 2px 0 #000;max-width:100%;overflow:hidden;text-overflow:ellipsis}
          #sc-walk-ui .bar .hp{flex:1}#sc-walk-ui .bar .hp.low .big{animation:sc-hp-blink .6s steps(2) infinite}
          @keyframes sc-hp-blink{50%{color:#ff6a4a}}
          #sc-walk-ui .bar .face{flex:0 0 82px;padding:0;background:#1d1b18}
          #sc-walk-ui .face svg{width:70px;height:81px}
          #sc-walk-ui .face .skin{fill:#c88a5e;stroke:#3a2517;stroke-width:1}#sc-walk-ui .face .hair{fill:#5a3a22}
          #sc-walk-ui .face .eyes rect{fill:#fff}#sc-walk-ui .face .eyes .pupil{fill:#2a1a10;animation:sc-glance 5s steps(1) infinite}
          #sc-walk-ui .face.god .eyes rect{fill:#ffc61a}#sc-walk-ui .face.god .eyes .pupil{fill:#9a6a00}
          @keyframes sc-glance{0%{transform:none}40%{transform:translateX(-2px)}50%{transform:none}80%{transform:translateX(2px)}90%{transform:none}}
          #sc-walk-ui .face path{fill:none;stroke:#3a2517;stroke-width:1.6;stroke-linecap:round}#sc-walk-ui .face .x path{stroke:#2a1a10;stroke-width:2}
          #sc-walk-ui .face .blood path{stroke:#b3120c;stroke-width:2}#sc-walk-ui .face .blood circle{fill:#b3120c}
          #sc-walk-ui .face .m-ouch{fill:#5a0e0a;stroke:#3a2517}
          #sc-walk-ui .face .x,#sc-walk-ui .face .blood,#sc-walk-ui .face [class^=m-]{display:none}
          #sc-walk-ui .face.ok .m-ok,#sc-walk-ui .face.hurt .m-hurt,#sc-walk-ui .face.bad .m-bad,#sc-walk-ui .face.ouch .m-ouch,#sc-walk-ui .face.dead .m-bad{display:inline}
          #sc-walk-ui .face.hurt .blood,#sc-walk-ui .face.bad .blood,#sc-walk-ui .face.dead .blood{display:inline}
          #sc-walk-ui .face.bad .skin{fill:#b0745a}#sc-walk-ui .face.dead .skin{fill:#8d7a6a}
          #sc-walk-ui .face.dead .eyes{display:none}#sc-walk-ui .face.dead .x{display:inline}
          #sc-walk-ui .face.ouch .brow{transform:translateY(-2px)}#sc-walk-ui .face.ouch .eyes rect{height:5px}
          #sc-walk-ui .bar .slots{flex:1.2}
          #sc-walk-ui .slots .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:4px 12px;font-size:22px;font-weight:700;color:#6a6358}
          #sc-walk-ui .slots .grid .has{color:#e8c33a}#sc-walk-ui .slots .grid .on{color:#fff;text-shadow:0 0 6px #ffd84a}
          #sc-walk-ui .slots .grid span{position:relative;text-align:center}
          #sc-walk-ui .slots .grid i{position:absolute;left:50%;bottom:-6px;transform:translateX(-50%);display:flex;gap:2px}
          #sc-walk-ui .slots .grid b{width:4px;height:4px;background:#8a7a3a}#sc-walk-ui .slots .grid b.on{background:#fff;box-shadow:0 0 4px #ffd84a}
          #sc-walk-ui .bar .kills{flex:1.3}
          #sc-walk-ui .bar .keyhint{position:absolute;right:6px;top:-30px;padding:3px 8px;border:0;border-radius:6px;pointer-events:auto;cursor:pointer;
            background:rgba(20,22,30,.6);color:#fff;font:600 12px/1.2 system-ui,sans-serif;letter-spacing:0;text-transform:none}
          #sc-walk-ui .help{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92vw,760px);max-height:calc(100vh - 140px);overflow:auto;box-sizing:border-box;
            padding:18px 22px;background:rgba(20,22,30,.88);border:2px solid #6d675d;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.6);display:none;pointer-events:auto;
            columns:2 300px;column-gap:28px}
          #sc-walk-ui.help-open .help{display:block}
          #sc-walk-ui .help h3{margin:0 0 6px;font:700 16px/1.2 Bahnschrift,'DIN Alternate','DIN Condensed','Roboto Condensed','Segoe UI',system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#e8c33a;break-after:avoid}
          #sc-walk-ui .help section{break-inside:avoid;margin-bottom:14px}
          #sc-walk-ui .help .row{display:flex;gap:10px;align-items:baseline;padding:2px 0;font-weight:500;font-size:13px}
          #sc-walk-ui .help .k{flex:0 0 118px;text-align:right}
          #sc-walk-ui .help kbd{display:inline-block;padding:1px 6px;border-radius:4px;background:#e9e4d8;color:#222;font:700 12px/1.3 system-ui,sans-serif;box-shadow:0 2px 0 #8b8577}
          #sc-walk-ui .help .close{display:block;margin-top:4px;font-size:12px;opacity:.7;column-span:all;text-align:center}
        </style>
        <canvas class="arrows"></canvas>
        <canvas class="radar"></canvas>
        <div class="cross"></div>
        <button class="stop" type="button">Stoppen met lopen</button>
        <div class="sc-note"></div>
        <div class="pad"><i></i></div>
        <div class="bar">
          <div class="wpn"><span class="big">–</span><span class="lbl">Wapen</span></div>
          <div class="hp"><span class="big">100%</span><span class="lbl">Gezondheid</span></div>
          <div class="face ok">${FACE}</div>
          <div class="slots"><div class="grid"></div><span class="lbl">Wapens</span></div>
          <div class="kills"><span class="big">0</span><span class="lbl">FTE bespaard</span></div>
          <button class="keyhint" type="button">I: toetsen</button>
        </div>
        <div class="help"></div>`;
      ui.querySelector('.stop').addEventListener('click', leave);
      radarCv = ui.querySelector('.radar'); arrowCv = ui.querySelector('.arrows');
      ui.querySelector('.keyhint').addEventListener('click', () => toggleHelp());
      ui.querySelector('.help').addEventListener('click', () => toggleHelp(false));
      flashEl = ui.querySelector('.sc-note');
      // touch joystick
      const pad = ui.querySelector('.pad'), knob = pad.querySelector('i');
      let pid = null;
      const move = (e) => {
        const r = pad.getBoundingClientRect();
        let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
        const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
        stick.x = x; stick.y = y;
        knob.style.transform = `translate(${x * 36}px, ${y * 36}px)`;
      };
      pad.addEventListener('pointerdown', (e) => { pid = e.pointerId; pad.setPointerCapture(pid); move(e); });
      pad.addEventListener('pointermove', (e) => { if (e.pointerId === pid) move(e); });
      const end = (e) => { if (e.pointerId !== pid) return; pid = null; stick.x = stick.y = 0; knob.style.transform = ''; };
      pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
      document.body.appendChild(ui);
    }
    ui.style.display = on ? '' : 'none';
    ui.classList.toggle('touch', !usingMouse);
    document.documentElement.classList.toggle('sc-walking', !!on);
    if (!on) toggleHelp(false);
    updateHud();
  }

  function updateHud() {
    if (!ui) return;
    const q = (s) => ui.querySelector(s);
    q('.wpn .big').textContent = weaponLabel();
    // a lit number per slot; a group shows a dot per weapon in it, the one in your hands bright
    q('.slots .grid').innerHTML = Array.from({ length: 9 }, (_, i) => {
      const ids = slotIds('Digit' + (i + 1)), on = !driver && ids.includes(weapon), cls = !ids.length ? '' : on ? 'has on' : 'has';
      const dots = ids.length > 1 ? `<i>${ids.map((id) => `<b class="${id === weapon && !driver ? 'on' : ''}"></b>`).join('')}</i>` : '';
      return `<span class="${cls}" title="${ids.map((id) => WEAPONS[id].name).join(' / ')}">${i + 1}${dots}</span>`;
    }).join('');
    const pct = health.value == null ? 100 : Math.max(0, Math.round((health.value / health.max) * 100));
    q('.hp .big').textContent = pct + '%';
    q('.hp').classList.toggle('low', pct > 0 && pct <= 25);
    const mood = pct <= 0 ? 'dead' : Date.now() < health.ouchUntil ? 'ouch' : pct >= 70 ? 'ok' : pct >= 40 ? 'hurt' : 'bad';
    q('.face').className = 'face ' + mood + (god ? ' god' : '');
    q('.kills .big').textContent = kills;
  }
  window.addEventListener('sc:kill', () => { kills++; updateHud(); });
  // the weapon's name in the status bar, with the AK's rounds (↻ while reloading) or a plugin's label()
  function weaponLabel() {
    if (driver) return 'Auto';
    const W = WEAPONS[weapon];
    if (!W) return '–';
    if (weapon === 'ak47') return `${W.name} · ${akReload >= 0 ? '↻' : akAmmo}`;
    let extra = '';
    if (W.plugin && typeof W.plugin.label === 'function') { try { extra = W.plugin.label() || ''; } catch { extra = ''; } }
    return extra ? `${W.name} · ${extra}` : W.name;
  }

  // "key: action · key: action" → rows
  const helpRows = (text) => text.split(' · ').map((part) => {
    const i = part.indexOf(': ');
    return i < 0 ? ['', part] : [part.slice(0, i), part.slice(i + 2)];
  });
  const WALK_HELP = 'WASD / pijltjes: lopen · muis: rondkijken · Shift: rennen · komma / punt: langzamer / sneller · R / F: hoger / lager (tot 500 m) · V: bovenaanzicht · I: toetsen tonen / verbergen · Esc: stoppen';
  function renderHelp() {
    const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const keyHtml = (k) => k.split(/ \/ /).map((x) => `<kbd>${esc(x)}</kbd>`).join(' / ');
    const section = (title, rows) => `<section><h3>${esc(title)}</h3>${rows.map(([k, a]) => `<div class="row"><span class="k">${k ? keyHtml(k) : ''}</span><span>${esc(a)}</span></div>`).join('')}</section>`;
    let html = driveHelp ? section('Rijden', helpRows(driveHelp)) : section('Lopen', helpRows(WALK_HELP));
    if (SHOOTING && !driver) {
      const rows = [['klik', 'schieten (AK-47, minigun, vlammenwerper, vriesstraal: ingedrukt houden)'], ['scrollwiel / Q', 'volgend wapen'],
        ['cijfer nog eens', 'volgend wapen onder dat cijfer'], ['0', 'geen wapen']];
      for (let n = 1; n <= 9; n++) { const ids = slotIds('Digit' + n); if (ids.length) rows.push([String(n), ids.map((id) => WEAPONS[id].name).join(' / ')]); }
      html += section('Wapens', rows);
    }
    if (extraHelp.length) html += section('Overig', extraHelp.flatMap(helpRows));
    ui.querySelector('.help').innerHTML = html + '<span class="close">I of klik: sluiten</span>';
  }
  function toggleHelp(on = !helpOpen) {
    helpOpen = !!on;
    if (!ui) return;
    if (helpOpen) renderHelp();
    ui.classList.toggle('help-open', helpOpen);
  }
  function flash(text, ms = 900) {
    if (!flashEl) return;
    flashEl.textContent = text; flashEl.style.opacity = '1';
    clearTimeout(flashTimer); flashTimer = setTimeout(() => { flashEl.style.opacity = '0'; }, ms);
  }

  // ---------- 7. starting at a building ----------
  // The city data the app itself reads (also when the auto-layout script changed it) and the
  // app's own helpers (exact footprint and front door of a building) – both from the core.
  let city = null, appModule = null;
  whenCore((c) => c.onCity((d) => { city = d; c.app().then((m) => { appModule = m; }).catch(() => {}); }));

  // World box per building group (for clicking and as a fallback).
  function groupBox(g) {
    const V = appCamera.position.constructor, v = new V();
    let b = null;
    eachMesh([g], (o, mw) => {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(mw);
        if (!b) b = [v.x, v.y, v.z, v.x, v.y, v.z];
        else { b[0] = Math.min(b[0], v.x); b[1] = Math.min(b[1], v.y); b[2] = Math.min(b[2], v.z);
               b[3] = Math.max(b[3], v.x); b[4] = Math.max(b[4], v.y); b[5] = Math.max(b[5], v.z); }
      }
    });
    return b;
  }

  // Remember which building was clicked in the normal view: our own ray test against the
  // buildings' boxes (the app doesn't tell us), used to tell apart buildings with the same name.
  let lastPick = null, downAt = null;
  window.addEventListener('pointerdown', (e) => { if (!walking && renderer && e.target === renderer.domElement) downAt = [e.clientX, e.clientY]; }, true);
  // Building under a screen point in the normal (top-down) view, or null.
  function pickAt(clientX, clientY) {
    if (!renderer || !appCamera || !appScene) return null;
    const r = renderer.domElement.getBoundingClientRect();
    const V = appCamera.position.constructor;
    const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = -((clientY - r.top) / r.height) * 2 + 1;
    const o = new V(nx, ny, -1).unproject(appCamera), d = new V(nx, ny, 1).unproject(appCamera).sub(o);
    let best = null;
    for (const g of buildingGroups()) {
      const b = groupBox(g); if (!b) continue;
      let t0 = 0, t1 = Infinity, ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        const oo = [o.x, o.y, o.z][k], dd = [d.x, d.y, d.z][k];
        if (Math.abs(dd) < 1e-9) { if (oo < b[k] || oo > b[k + 3]) ok = false; continue; }
        let a = (b[k] - oo) / dd, c = (b[k + 3] - oo) / dd; if (a > c) [a, c] = [c, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 > t1) ok = false;
      }
      if (ok && (!best || t0 < best.t)) best = { t: t0, id: g.userData.projectId };
    }
    return best ? best.id : null;
  }

  window.addEventListener('pointerup', (e) => {
    if (walking || !renderer || e.target !== renderer.domElement || !downAt) return;
    if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;     // that was a drag
    lastPick = pickAt(e.clientX, e.clientY);
  }, true);

  // Double-click a building: start walking in front of its door straight away. Double-click open
  // ground outside the city (no road or building within OPEN_GROUND): start right there, looking
  // at the middle of the city.
  window.addEventListener('dblclick', (e) => {
    if (walking || !renderer || e.target !== renderer.domElement) return;
    const id = pickAt(e.clientX, e.clientY);
    const st = (id != null && doorStart(id)) || openGroundStart(e.clientX, e.clientY);
    if (!st) return;                                     // not on a building or open ground: leave it to the app
    e.preventDefault(); e.stopImmediatePropagation();
    // the two clicks also opened the info card; close it once React has rendered it
    setTimeout(() => document.querySelector('.info-card .m-close')?.click(), 0);
    enter(e, st);
  }, true);

  // Which project the open info card is about: its title, made unique by the last click.
  function cardProjectId() {
    const title = (document.querySelector('.info-card #info-title')?.textContent || '').trim();
    const placed = (city?.projects || []).filter((p) => typeof p.gx === 'number' && typeof p.gy === 'number');
    const same = placed.filter((p) => (p.name || '').trim() === title);
    if (lastPick != null && same.some((p) => String(p.id) === String(lastPick))) return lastPick;
    if (same.length) return same[0].id;
    return city ? null : lastPick;    // no data at all: trust the click
  }

  const NORMALS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // facing 0=N 1=E 2=S 3=W → outward direction
  // Spot just in front of the building's door (on its side of the street), looking at the building.
  function doorStart(id) {
    const p = (city?.projects || []).find((q) => String(q.id) === String(id));
    const g = appScene && buildingGroups().find((q) => String(q.userData.projectId) === String(id));
    let door = null, n = null;
    if (p && typeof p.gx === 'number' && NORMALS[p.facing]) {
      n = NORMALS[p.facing];
      try {
        const [b] = appModule.v([p]);
        const keys = appModule.a(p.gx, p.gy, b.fp.base ?? b.fp, p.facing);
        if (keys.length) {
          let sx = 0, sz = 0;
          for (const k of keys) { const [x, y, t] = k.split(','); sx += t === 'h' ? +x + 0.5 : +x; sz += t === 'h' ? +y : +y + 0.5; }
          door = [sx / keys.length, sz / keys.length];
        }
      } catch {}
    }
    // not a project but says where its door is (the public buildings): a point on the road line, like the app's
    const sd = !door && g && g.userData.scDoor;
    if (sd && NORMALS[sd.facing]) { door = [sd.x, sd.z]; n = NORMALS[sd.facing]; }
    const b = g && groupBox(g);
    if (!door && b) {
      n = n || [0, 1];                                   // facing unknown: start on the south side
      const cx = (b[0] + b[3]) / 2, cz = (b[2] + b[5]) / 2;
      // applyStart steps 0.2 back from the door line (the app's door line is the lot's edge); from the
      // building's own wall that would be inside it, so put the "door line" out beyond the wall
      door = [n[0] ? (n[0] > 0 ? b[3] : b[0]) + n[0] * 0.45 : cx, n[1] ? (n[1] > 0 ? b[5] : b[2]) + n[1] * 0.45 : cz];
    }
    if (!door) return null;
    return { door, n };
  }

  // Where a screen point in the normal (top-down) view meets the ground (y = 0), or null.
  function groundAt(clientX, clientY) {
    if (!renderer || !appCamera) return null;
    const r = renderer.domElement.getBoundingClientRect();
    const V = appCamera.position.constructor;
    const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = -((clientY - r.top) / r.height) * 2 + 1;
    const a = new V(nx, ny, -1).unproject(appCamera), b = new V(nx, ny, 1).unproject(appCamera);
    const dy = b.y - a.y; if (Math.abs(dy) < 1e-9) return null;
    const t = -a.y / dy; if (t < 0) return null;
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
  }
  // Open ground outside the city: a start there, facing the middle of the city (null if a road or
  // building is within OPEN_GROUND).
  function openGroundStart(clientX, clientY) {
    const g = groundAt(clientX, clientY); if (!g) return null;
    const near = (x0, z0, x1, z1) => Math.hypot(Math.max(x0 - g.x, 0, g.x - x1), Math.max(z0 - g.z, 0, g.z - z1)) < OPEN_GROUND;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, any = false;
    const grow = (a, b, c, d) => { any = true; x0 = Math.min(x0, a); x1 = Math.max(x1, c); z0 = Math.min(z0, b); z1 = Math.max(z1, d); };
    // roads: "x,y,h" runs from (x, y) to (x + 1, y), "x,y,v" to (x, y + 1)
    for (const k of (city && city.roads) || []) {
      const [x, y, t] = String(k).split(','), rx = +x, rz = +y, ex = t === 'h' ? rx + 1 : rx, ez = t === 'h' ? rz : rz + 1;
      if (!Number.isFinite(rx) || !Number.isFinite(rz)) continue;
      if (near(rx, rz, ex, ez)) return null;
      grow(rx, rz, ex, ez);
    }
    for (const grp of buildingGroups()) {
      const b = groupBox(grp); if (!b) continue;
      if (near(b[0], b[2], b[3], b[5])) return null;
      grow(b[0], b[2], b[3], b[5]);
    }
    if (!any) return null;
    return { at: [g.x, g.z], look: [(x0 + x1) / 2, (z0 + z1) / 2] };
  }

  function applyStart(st) {
    if (st.at) {                                         // open ground: stand there, face the centre
      pos.x = st.at[0]; pos.z = st.at[1];
      yaw = Math.atan2(-(st.look[0] - pos.x), -(st.look[1] - pos.z));
      pitch = 0.05;
      return;
    }
    const { door, n } = st;
    // The road runs on the door line; start on the sidewalk just in front of the door, and step
    // further out if a wall or porch is in the way.
    let x = door[0] - n[0] * 0.2, z = door[1] - n[1] * 0.2;
    for (let i = 0; i < 30 && blocked(x, z); i++) { x += n[0] * 0.05; z += n[1] * 0.05; }
    pos.x = x; pos.z = z;
    yaw = Math.atan2(n[0], n[1]) + (START_FACING === 'street' ? Math.PI : 0);
    pitch = START_FACING === 'street' ? 0.05 : 0.3;
  }

  function walkFromCard(e) {
    const id = cardProjectId();
    const st = id != null && doorStart(id);
    if (!st) { alert('Dit gebouw staat (nog) niet op de kaart.'); return; }
    document.querySelector('.info-card .m-close')?.click();   // close the info card
    enter(e, st);
  }

  // "Lopen" button in the building's info card
  function ensureCardButton() {
    const row = document.querySelector('.info-card .info-actions');
    if (!row || row.querySelector('.sc-walk-here')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-neutral sc-walk-here';
    btn.title = 'Begin met lopen voor de deur van dit gebouw';
    btn.innerHTML = ICON.replace('width="24" height="24"', 'width="18" height="18"') + ' Lopen';
    btn.addEventListener('click', walkFromCard);
    row.insertBefore(btn, row.firstChild);
  }

  // ---------- 8. menu button ----------
  const SVG = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="g-ico" aria-hidden="true"';
  // Lucide "footprints"
  const ICON = `<svg ${SVG}><path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/></svg>`;

  function ensureButton() {
    if (document.getElementById('sc-walk-toggle')) return;
    const row = document.querySelector('.hz-tr .menu-mini');
    if (!row) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn small';
    btn.id = 'sc-walk-toggle';
    btn.title = 'Lopen door de stad';
    btn.setAttribute('aria-label', 'Lopen door de stad');
    btn.innerHTML = '<b class="s-bg"></b>' + ICON;
    btn.addEventListener('click', (e) => enter(e));
    row.appendChild(btn);
  }
  const start = () => {
    ensureButton();
    ensureCardButton();
    new MutationObserver(() => { ensureButton(); ensureCardButton(); }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
