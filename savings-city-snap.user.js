// ==UserScript==
// @name         Savings City – the snap
// @namespace    savings-city-tweaks
// @version      1.4
// @description  🫰 in the disasters menu: a snap of the fingers and a flash – over the next 20 seconds half of the people slowly crumble into brown dust that drifts on a soft wind, sinks to the ground and disappears. Only in your browser – reload to rebuild.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs savings-city-core (scene, classes, frame loop, sound). Uses residents (skin(p, 'dust'): the
 * people who crumble, with their colours; alarm, screamAt) and cops (skin(i, 'dust'): officers)
 * when they're there. No buildings needed.
 *
 * How it works
 * ------------
 * - One snap at a time: a snap of the fingers, a warm white flash (FLASH s), then for DURATION s
 *   people turn to dust. When it starts, half (SHARE) of everyone outside (residents not inside,
 *   down or gone; officers in exit / fight) is counted and that many turns are spread over
 *   [FIRST, DURATION − CRUMBLE] (a little random). At each turn someone still outside is picked
 *   at random and taken out of the city (skin(…, 'dust'), so they count in the bodycount); a figure
 *   in their own colours (trousers, shirt, skin, hair) stands where they were: exactly their shape,
 *   cut into small cells of about VOXEL that fill it without gaps (so it looks just like them until it
 *   crumbles; hollow), facing the way they faced.
 * - Crumbling (CRUMBLE s): the figure first goes ashen (its colours fade towards ASH), then the
 *   cubes come loose from the head down (a bit random, the side facing the wind a little earlier),
 *   so the legs go last and nothing floats. A loose cube turns dust brown, tumbles, gets smaller,
 *   gets a small puff up and then sinks slowly (FALL tiles/s) while the wind carries it.
 * - The wind: one direction per snap (random), soft (WIND tiles/s) with slow gusts that are the
 *   same for every piece, so all the dust drifts the same way. A piece never ends up more than
 *   MAX_DRIFT (3 m) from where its person stood: the wind eases off as it gets near that and the
 *   distance is clamped. On the ground a piece stops and shrinks away in GROUND_LIFE s.
 * - Nobody panics: the others carry on as if nothing happened. The dusted are gone for good:
 *   residents' crowd target is lowered (scResidents.shrinkCrowd), so nobody walks out of a
 *   building to replace them.
 * - All cubes are one InstancedMesh; a piece takes a free slot and the mesh doubles when none is
 *   left, so a crumbling figure is never cut short. Colours are written into its instanceColor
 *   array directly.
 * - Sound: the snap (a sharp click with a low, rolling thump), a soft sandy hiss for each person
 *   who crumbles (at most a few at a time).
 * Test hooks: window.scSnap = { start(opts), state, wind }.
 */
(function () {
  'use strict';

  // ---- settings (tiles; 1 tile ≈ 20 m; a person is 0.135 tall; seconds) ----
  const DURATION = 20;               // people crumble during this many seconds after the snap
  const FIRST = 1.2;                 // the first one starts this long after the flash
  const CRUMBLE = 5;                 // seconds from the first ashen look to the last cube coming loose
  const ASHEN = 1.2;                 // …of which this many seconds turning ashen before cubes come loose
  const SHARE = 0.5;                 // share of the people outside that turns to dust
  const VOXEL = 0.0085;              // cube size (≈ 17 cm)
  const WIND = 0.022;                // wind speed, tiles/s (≈ 0.45 m/s: a soft breeze)
  const GUST = 0.35;                 // ± share of the wind speed in slow gusts
  const MAX_DRIFT = 0.15;            // a piece ends up at most this far from where its person stood (3 m)
  const FALL = [0.018, 0.032];       // how fast the pieces sink, tiles/s
  const GROUND_LIFE = [1.2, 2.6];    // seconds a piece lies on the ground before it's gone
  const FLASH = 1.1;                 // seconds the flash takes to fade
  const ASH = '#8a7d70';             // the ashen colour a figure fades towards
  const DUST = ['#6b4a2b', '#7a5532', '#5c3d22', '#8a6440', '#735033'];
  const MAX_HISS = 4;                // at most this many hisses at once
  const SOUND = true;
  const CAP = 30000;                 // piece slots at first (the mesh doubles when it needs more)
  // -------------------------------------------

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const C = () => window.scCore;
  const RES = () => window.scResidents;
  const COPS = () => window.scCops;
  const out = (ctx) => (C() ? C().out(ctx) : ctx.destination);
  let K = null, scene = null;
  function noSnow(m) { m.defines = { ...(m.defines || {}), SNOW_COVER: '-0.50' }; return m; }

  const H_PERSON = 0.135;
  const COP_COLORS = { trousers: '#1f2a4a', shirt: '#3b5a9a', skin: '#e0b48f', hair: '#1f2a4a', bald: false };
  const ANY = { shirt: '#4f8fd8', trousers: '#2f4a7a', skin: '#eec4a2', hair: '#3d2a1c', bald: false };
  // the figure exactly as residents and the app draw a person (person-local, feet at 0, faces +z):
  // [part, x0, y0, z0, w, h, d] from the box's lowest corner; body = legs and shirt (a child's are
  // narrower and shorter), head = skin and hair (a child's sits lower)
  const LEG = 0.048, TORSO = 0.055, HEAD = 0.022, HEAD_Y = LEG + TORSO + 0.002, CHILD_W = 0.78;
  const FIGURE = [['legs', -0.013, 0, -0.008, 0.026, LEG, 0.016], ['shirt', -0.016, LEG, -0.01, 0.032, TORSO, 0.02],
    ['skin', -0.011, HEAD_Y, -0.011, HEAD, HEAD, HEAD], ['hair', -0.012, HEAD_Y + HEAD - 0.003, -0.012, 0.024, 0.009, 0.024],
    ['hair', -0.012, HEAD_Y + 0.006, -0.012, 0.024, HEAD - 0.006, 0.006]];

  // the figure cut into cells of about VOXEL: [x, y, z (cell centre), part, w, h, d (cell size)].
  // The cells fill each box exactly (no gaps: it looks just like the person until it crumbles);
  // only the outside of each box (hollow).
  const VOXELS = (() => {
    const V = [];
    for (const [kind, x0, y0, z0, w, h, d] of FIGURE) {
      const nx = Math.max(1, Math.round(w / VOXEL)), ny = Math.max(1, Math.round(h / VOXEL)), nz = Math.max(1, Math.round(d / VOXEL));
      const cw = w / nx, ch = h / ny, cd = d / nz;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
        if (i > 0 && i < nx - 1 && j > 0 && j < ny - 1 && k > 0 && k < nz - 1) continue;
        V.push([x0 + (i + 0.5) * cw, y0 + (j + 0.5) * ch, z0 + (k + 0.5) * cd, kind, cw, ch, cd]);
      }
    }
    return V;
  })();

  function cubeGeometry() {
    const v = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const P = []; for (const t of f) for (const i of t) P.push(...v[i]);
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.computeVertexNormals();
    return g;
  }

  // ---------- set-up ----------
  let ready = false, mesh = null, colArr = null, tmpColor = null, ashRGB = null, dustRGB = null;
  function ensure() {
    if (ready) return true;
    const c = C();
    K = c && c.classes && c.classes();
    if (!K || !K.Instanced || !K.Geometry || !K.Attr || !K.Color || !K.Lambert || !c.scene) return false;
    scene = c.scene;
    tmpColor = new K.Color();
    const rgb = (hex) => { tmpColor.set(hex); return [tmpColor.r, tmpColor.g, tmpColor.b]; };
    ashRGB = rgb(ASH); dustRGB = DUST.map(rgb);
    mesh = new K.Instanced(cubeGeometry(), noSnow(new K.Lambert({ color: '#ffffff' })), CAP);
    mesh.frustumCulled = false; mesh.name = 'sc-snap-dust'; mesh.userData.scSnap = true; mesh.userData.scPuff = true;
    const w = new K.Color('#ffffff'); for (let i = 0; i < CAP; i++) mesh.setColorAt(i, w);
    colArr = mesh.instanceColor.array;
    mesh.instanceMatrix.array.fill(0); mesh.count = 0;
    scene.add(mesh);
    c.onFrame(step);
    ready = true;
    return true;
  }

  // ---------- pieces ----------
  // per piece: x y z, vx vy vz, ox oz (where its person stood), ground, state (0 free slot, 1 in the
  // figure, 2 loose, 3 on the ground), t (seconds in this state), loose (figure time it comes
  // loose), size (as a loose cube), fall, yaw, pitch, spin, r0 g0 b0 (own colour), dust (index),
  // person (figure index), ground life, cw ch cd (its cell's size in the figure)
  const PS = 26;
  const X = 0, Y = 1, Z = 2, VX = 3, VY = 4, VZ = 5, OX = 6, OZ = 7, GR = 8, ST = 9, T = 10, LOOSE = 11, SZ = 12, FL = 13,
    YAW = 14, PIT = 15, SPIN = 16, R0 = 17, G0 = 18, B0 = 19, DU = 20, FIG = 21, LIFE = 22, CW = 23, CH = 24, CD = 25;
  let cap = CAP, D = new Float32Array(cap * PS);
  let next = 0, used = 0;
  // a free slot (state 0), searched from where the last one was taken; none left: the mesh grows
  function take() {
    for (let n = 0; n < cap; n++) {
      const i = (next + n) % cap;
      if (D[i * PS + ST] === 0) { next = (i + 1) % cap; used = Math.max(used, i + 1); return i; }
    }
    const i = cap;
    grow(cap * 2);
    next = i + 1; used = i + 1;
    return i;
  }
  // room for at least `need` pieces: a bigger mesh (same geometry and material), pieces copied over
  function grow(need) {
    let c2 = cap;
    while (c2 < need) c2 *= 2;
    if (c2 === cap) return;
    const D2 = new Float32Array(c2 * PS); D2.set(D); D = D2;
    const old = mesh;
    mesh = new K.Instanced(old.geometry, old.material, c2);
    mesh.frustumCulled = false; mesh.name = old.name; Object.assign(mesh.userData, old.userData);
    const w = new K.Color('#ffffff'); for (let i = 0; i < c2; i++) mesh.setColorAt(i, w);
    mesh.instanceColor.array.set(old.instanceColor.array);
    colArr = mesh.instanceColor.array;
    mesh.instanceMatrix.array.fill(0); mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    mesh.count = old.count; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
    scene.remove(old); scene.add(mesh);
    try { old.dispose(); } catch (e) { /* (nothing to free) */ }
    cap = c2;
  }
  // pieces in use now (any state but free)
  function inUse() { let n = 0; for (let i = 0; i < used; i++) if (D[i * PS + ST] !== 0) n++; return n; }

  // the figures that are crumbling: { t, x, z } (t: seconds since they started)
  const figures = [];
  let snap = null, killed = 0, wind = { x: 1, z: 0 }, windT = 0, hisses = 0;

  function crumble(info) {
    const col = info.colors || (info.cop ? COP_COLORS : ANY);
    const k = info.k || 1, kw = k < 1 ? CHILD_W : 1, y0 = typeof info.y === 'number' ? info.y : 0.04;
    const th = typeof info.th === 'number' ? info.th : 0, cs = Math.cos(th), sn = Math.sin(th);
    const fig = figures.length; figures.push({ t: 0, x: info.x, z: info.z });
    const top = info.h || H_PERSON;
    for (const [lx0, ly0, lz0, kind, cw, ch0, cd] of VOXELS) {
      if (kind === 'hair' && col.bald) continue;
      const hex = kind === 'legs' ? col.trousers : kind === 'shirt' ? col.shirt : kind === 'skin' ? col.skin : col.hair;
      tmpColor.set(hex);
      const i = take(), b = i * PS;
      // a child: body narrower and shorter, head lower (as residents draw them)
      const body = kind === 'legs' || kind === 'shirt';
      const lx = lx0 * (body ? kw : 1), lz = lz0 * (body ? kw : 1), ly = body ? ly0 * k : ly0 - (1 - k) * HEAD_Y, ch = ch0 * (body ? k : 1);
      // turned the way they faced (rotY(th), as residents and the app draw them)
      const x = info.x + lx * cs + lz * sn, z = info.z - lx * sn + lz * cs, y = y0 + ly;
      D[b + X] = x; D[b + Y] = y; D[b + Z] = z; D[b + VX] = 0; D[b + VY] = 0; D[b + VZ] = 0;
      D[b + OX] = info.x; D[b + OZ] = info.z; D[b + GR] = y0;
      D[b + ST] = 1; D[b + T] = 0; D[b + SZ] = Math.cbrt(cw * ch * cd) * (body ? kw : 1);
      D[b + CW] = cw * (body ? kw : 1); D[b + CH] = ch; D[b + CD] = cd * (body ? kw : 1); D[b + FL] = rnd(FALL[0], FALL[1]);
      D[b + YAW] = th; D[b + PIT] = 0; D[b + SPIN] = rnd(1.5, 4) * (Math.random() < 0.5 ? -1 : 1);
      D[b + R0] = tmpColor.r; D[b + G0] = tmpColor.g; D[b + B0] = tmpColor.b;
      D[b + DU] = (Math.random() * DUST.length) | 0; D[b + FIG] = fig; D[b + LIFE] = rnd(GROUND_LIFE[0], GROUND_LIFE[1]);
      // when it comes loose: from the head down, a bit random, the side facing the wind a little earlier
      const up = clamp01((y - y0) / top), windward = ((x - info.x) * -wind.x + (z - info.z) * -wind.z) / 0.02;
      const f = clamp01(0.68 * (1 - up) + 0.24 * Math.random() - 0.08 * Math.max(-1, Math.min(1, windward)) + 0.04);
      D[b + LOOSE] = ASHEN + f * (CRUMBLE - ASHEN);
      // its own colour now
      colArr[i * 3] = tmpColor.r; colArr[i * 3 + 1] = tmpColor.g; colArr[i * 3 + 2] = tmpColor.b;
    }
    // (nobody runs: the others don't seem to notice)
    hiss();
  }

  // someone still outside, at random: taken out of the city, their figure starts to crumble
  function takeSomeone() {
    const res = RES(), list = [];
    if (res && res.people) for (const q of res.people) if (q && q.state !== 'inside' && q.state !== 'down' && q.state !== 'gone') list.push({ who: 'res', q });
    const cops = (COPS() && typeof COPS().officers === 'function' && COPS().officers()) || [];
    cops.forEach((c, i) => { if (c && (c.state === 'exit' || c.state === 'fight')) list.push({ who: 'cop', i }); });
    if (!list.length) return false;
    const f = list[(Math.random() * list.length) | 0];
    let info = null;
    try { info = f.who === 'res' ? res.skin(f.q, 'dust') : COPS().skin(f.i, 'dust'); } catch (e) { console.warn('[snap] take', e); }
    if (!info) return false;
    // gone for good: residents doesn't send someone out of a building to take their place
    if (f.who === 'res') try { if (res.shrinkCrowd) res.shrinkCrowd(1); } catch (e) { /* (older residents) */ }
    crumble(info);
    killed++;
    return true;
  }
  function countOutside() {
    const res = RES();
    let n = 0;
    if (res && res.people) for (const q of res.people) if (q && q.state !== 'inside' && q.state !== 'down' && q.state !== 'gone') n++;
    const cops = (COPS() && typeof COPS().officers === 'function' && COPS().officers()) || [];
    return n + cops.filter((c) => c && (c.state === 'exit' || c.state === 'fight')).length;
  }

  // ---------- the snap ----------
  let flashEl = null;
  function start(opts = {}) {
    if (!C()) { alert('De vingerknip heeft het core-script nodig (savings-city-core).'); return null; }
    if (!ensure()) { alert('De 3D-stad is nog niet geladen.'); return null; }
    if (snap) return null;
    const a = typeof opts.wind === 'number' ? opts.wind : Math.random() * Math.PI * 2;
    wind = { x: Math.cos(a), z: Math.sin(a) };
    windT = Math.random() * 100;
    const total = countOutside(), n = Math.floor(total * (opts.share ?? SHARE));
    const turns = [], span = DURATION - CRUMBLE - FIRST;
    for (let k = 0; k < n; k++) turns.push(FIRST + span * Math.min(1, (k + Math.random() * 0.9) / n));
    grow(inUse() + n * VOXELS.length + 1);       // room for everyone at once: no growing mid-snap
    snap = { t: 0, turns, people: n, total };
    killed = 0;
    flash();
    snapSound();
    updateButton();
    return { people: n, outside: total, wind: a };
  }
  function flash() {
    if (!document.body) return;
    if (!flashEl) {
      flashEl = document.createElement('div');
      flashEl.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 50% 45%,#fffaf0 0%,#ffe9c4 55%,#f3c98a 100%);pointer-events:none;z-index:10000;opacity:0';
      document.body.appendChild(flashEl);
    }
    flashEl.style.opacity = '1';
  }

  function step(dt) {
    if (!ready) return;
    dt = Math.min(dt, 0.05);
    windT += dt;
    if (snap) {
      snap.t += dt;
      const t = snap.t;
      if (flashEl) flashEl.style.opacity = String(t < 0.06 ? 1 : Math.max(0, 1 - (t - 0.06) / FLASH) ** 2);
      while (snap.turns.length && snap.turns[0] <= t) {
        snap.turns.shift();
        try { takeSomeone(); } catch (e) { console.warn('[snap] turn', e); }
      }
      // over when everyone has crumbled and the last dust is down
      if (!snap.turns.length && t > DURATION && !used) { snap = null; updateButton(); }
    }
    for (const f of figures) f.t += dt;
    stepPieces(dt);
    if (!snap && figures.length && !used) figures.length = 0;
  }

  // the wind right now (the same for every piece): its direction, a soft speed with slow gusts
  function windSpeed() {
    return WIND * (1 + GUST * (0.6 * Math.sin(windT * 0.55) + 0.4 * Math.sin(windT * 1.37 + 1.3)));
  }

  function stepPieces(dt) {
    const m = mesh.instanceMatrix.array;
    const ws = windSpeed(), wx = wind.x * ws, wz = wind.z * ws;
    let hi = 0, colorDirty = false;
    for (let i = 0; i < used; i++) {
      const b = i * PS, e = i * 16;
      const st = D[b + ST];
      if (st === 0) { if (m[e + 15] !== 0) m.fill(0, e, e + 16); continue; }
      hi = i + 1;
      let s = D[b + SZ], ci = i * 3, sx, sy, sz;
      if (st === 1) {                                               // still part of the figure
        const ft = figures[D[b + FIG]].t;
        const ash = clamp01(ft / ASHEN) * 0.55 + clamp01((ft - ASHEN) / (CRUMBLE - ASHEN)) * 0.25;
        colArr[ci] = D[b + R0] + (ashRGB[0] - D[b + R0]) * ash;
        colArr[ci + 1] = D[b + G0] + (ashRGB[1] - D[b + G0]) * ash;
        colArr[ci + 2] = D[b + B0] + (ashRGB[2] - D[b + B0]) * ash;
        colorDirty = true;
        sx = D[b + CW]; sy = D[b + CH]; sz = D[b + CD];             // its cell: no gaps
        if (ft >= D[b + LOOSE]) {                                  // it comes loose: a small puff
          D[b + ST] = 2; D[b + T] = 0;
          D[b + R0] = colArr[ci]; D[b + G0] = colArr[ci + 1]; D[b + B0] = colArr[ci + 2];
          D[b + VX] = rnd(-0.008, 0.008) + wx * 0.3; D[b + VY] = rnd(0.004, 0.022); D[b + VZ] = rnd(-0.008, 0.008) + wz * 0.3;
        }
      } else if (st === 2) {                                        // loose: drifts on the wind, sinks
        const t = (D[b + T] += dt);
        // the wind eases off near MAX_DRIFT from where the person stood
        const ox = D[b + X] - D[b + OX], oz = D[b + Z] - D[b + OZ], od = Math.hypot(ox, oz);
        const ease = clamp01((MAX_DRIFT - od) / (MAX_DRIFT * 0.35));
        const k = Math.min(1, dt * 1.6);                            // air drag: towards the wind's speed
        const flick = Math.sin(t * 3.1 + i) * 0.004;                // a little flutter across the wind
        D[b + VX] += (wx * ease - wind.z * flick - D[b + VX]) * k;
        D[b + VZ] += (wz * ease + wind.x * flick - D[b + VZ]) * k;
        D[b + VY] += (-D[b + FL] - D[b + VY]) * Math.min(1, dt * 1.2);
        let x = D[b + X] + D[b + VX] * dt, y = D[b + Y] + D[b + VY] * dt, z = D[b + Z] + D[b + VZ] * dt;
        const nx = x - D[b + OX], nz = z - D[b + OZ], nd = Math.hypot(nx, nz);
        if (nd > MAX_DRIFT) { x = D[b + OX] + nx / nd * MAX_DRIFT; z = D[b + OZ] + nz / nd * MAX_DRIFT; }
        if (y <= D[b + GR] + s * 0.3) { y = D[b + GR] + s * 0.3; D[b + ST] = 3; D[b + T] = 0; }
        D[b + X] = x; D[b + Y] = y; D[b + Z] = z;
        D[b + YAW] += D[b + SPIN] * dt; D[b + PIT] += D[b + SPIN] * 0.7 * dt;
        // dust brown within half a second; a bit smaller as it goes
        const c = clamp01(t / 0.5), du = dustRGB[D[b + DU]];
        colArr[ci] = D[b + R0] + (du[0] - D[b + R0]) * c;
        colArr[ci + 1] = D[b + G0] + (du[1] - D[b + G0]) * c;
        colArr[ci + 2] = D[b + B0] + (du[2] - D[b + B0]) * c;
        colorDirty = true;
        s *= 1 - 0.4 * clamp01(t / 2.5);
        const q = clamp01(t / 0.3);                                 // from its cell's shape to a cube
        sx = D[b + CW] + (s - D[b + CW]) * q; sy = D[b + CH] + (s - D[b + CH]) * q; sz = D[b + CD] + (s - D[b + CD]) * q;
      } else {                                                      // on the ground: shrinks away
        const t = (D[b + T] += dt), life = D[b + LIFE];
        if (t >= life) { D[b + ST] = 0; m.fill(0, e, e + 16); continue; }
        s *= 0.6 * (1 - t / life);
        sx = sy = sz = s;
      }
      // the matrix: rotY(yaw) · rotX(pitch) · scale (sx, sy, sz), at x y z
      const ya = D[b + YAW], pa = D[b + PIT], cy = Math.cos(ya), syw = Math.sin(ya), cp = Math.cos(pa), sp = Math.sin(pa);
      m[e] = cy * sx; m[e + 1] = 0; m[e + 2] = -syw * sx; m[e + 3] = 0;
      m[e + 4] = syw * sp * sy; m[e + 5] = cp * sy; m[e + 6] = cy * sp * sy; m[e + 7] = 0;
      m[e + 8] = syw * cp * sz; m[e + 9] = -sp * sz; m[e + 10] = cy * cp * sz; m[e + 11] = 0;
      m[e + 12] = D[b + X]; m[e + 13] = D[b + Y]; m[e + 14] = D[b + Z]; m[e + 15] = 1;
    }
    used = hi;
    if (!used) next = 0;
    mesh.count = hi;
    if (hi) mesh.instanceMatrix.needsUpdate = true;
    if (colorDirty) mesh.instanceColor.needsUpdate = true;
  }

  // ---------- sound ----------
  function actx() { const c = C(); return c && c.audio ? c.audio() : null; }
  function noise(a, seconds) {
    const c = C();                                                 // white noise, made once per length (core.noise)
    let buf = c && c.noise ? c.noise('snap-' + seconds, seconds) : null;
    if (!buf) { buf = a.createBuffer(1, Math.ceil(a.sampleRate * seconds), a.sampleRate); const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const src = a.createBufferSource(); src.buffer = buf;
    return src;
  }
  function snapSound() {
    if (!SOUND) return;
    try {
      const a = actx(); if (!a) return;
      const t = a.currentTime;
      // the click of the fingers: a very short, bright burst
      const n = noise(a, 0.06), hp = a.createBiquadFilter(), g = a.createGain();
      hp.type = 'bandpass'; hp.frequency.value = 2600; hp.Q.value = 1.2;
      n.connect(hp); hp.connect(g); g.connect(out(a));
      g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      n.start(t); n.stop(t + 0.06);
      // a low, rolling thump that dies away slowly
      const o = a.createOscillator(), og = a.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(90, t + 0.03); o.frequency.exponentialRampToValueAtTime(32, t + 2.2);
      o.connect(og); og.connect(out(a));
      og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.28, t + 0.08); og.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.start(t); o.stop(t + 2.5);
    } catch {}
  }
  // a soft sandy hiss while someone crumbles
  function hiss() {
    if (!SOUND || hisses >= MAX_HISS) return;
    try {
      const a = actx(); if (!a) return;
      const t = a.currentTime, len = CRUMBLE - ASHEN + 1.5;
      const n = noise(a, len), f = a.createBiquadFilter(), g = a.createGain();
      f.type = 'bandpass'; f.frequency.value = rnd(3500, 5500); f.Q.value = 0.7;
      n.connect(f); f.connect(g); g.connect(out(a));
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.0001, t + ASHEN * 0.8);
      g.gain.linearRampToValueAtTime(0.03, t + ASHEN + 0.6); g.gain.linearRampToValueAtTime(0.0001, t + len);
      n.start(t); n.stop(t + len);
      hisses++; n.onended = () => { hisses--; };
    } catch {}
  }

  // ---------- menu entry ----------
  const SVG = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="g-ico" aria-hidden="true"';
  // a hand with thumb and middle finger together, sparks where they snap
  const ICON = `<svg ${SVG}><path d="M9 21v-4l-3-4a2 2 0 0 1 3-2.5l1 1V5a1.5 1.5 0 0 1 3 0v5"/><path d="M13 10a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v3a7 7 0 0 1-4 7"/><path d="M17 3l1-1.5"/><path d="M20 5.5l1.6-.6"/><path d="M14.5 2.5l-.3-1.5"/></svg>`;
  function updateButton() { const c = window.scCore; if (c && c.menu) c.menu.update(); }
  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  whenCore((c) => c.menu && c.menu.add({
    id: 'snap', order: 27, icon: ICON,
    label: () => (snap ? 'Vingerknip bezig…' : 'Vingerknip'),
    active: () => !!snap,
    onClick: () => { try { actx(); } catch {} if (!snap) start(); },
  }));

  window.scSnap = {
    // snap; opts: wind (direction in radians), share (of the people outside)
    start: (opts) => start(opts || {}),
    get state() {
      let loose = 0, figure = 0, ground = 0, far = 0;
      for (let i = 0; i < used; i++) {
        const b = i * PS, st = D[b + ST];
        if (st === 1) figure++; else if (st === 2) loose++; else if (st === 3) ground++;
        if (st) far = Math.max(far, Math.hypot(D[b + X] - D[b + OX], D[b + Z] - D[b + OZ]));
      }
      return { t: snap ? snap.t : null, people: snap ? snap.people : 0, turnsLeft: snap ? snap.turns.length : 0, killed, figure, loose, ground, maxDrift: far };
    },
    get wind() { return { x: wind.x, z: wind.z, speed: windSpeed() }; },
  };
  // compiled at load, not at the first use (core 1.16): the dust
  ((fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn)))((c) => c.warm && c.warm(() => (ensure() ? [] : null)));
})();
