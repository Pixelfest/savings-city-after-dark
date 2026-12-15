// ==UserScript==
// @name         Savings City – giant worms
// @namespace    savings-city-tweaks
// @version      1.0
// @description  🪱 in the disasters menu: 3 giant earthworms tunnel in from afar pushing up the earth, roam the city for 30 seconds breaching and diving through buildings, cars, gas stations and people, then burrow away. A rocket shot blows a hole through one and freezes it dead. Only in your browser – reload to rebuild.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs savings-city-core (scene, classes, frame loop, sound, smoke, bits, lamps, traffic, damage
 * bus). Uses buildings (holes & rocket-like collapse), landmarks (exploding petrol pumps/tankers),
 * residents (devouring, panic, screams, blood), walk mode (shoot/rocket targets, cars, props,
 * radar), cops (officers, hurting walking player), rocket launcher (big fireball on kill) and
 * mountains (ground height outside the city) when they're there.
 *
 * How it works
 * ------------
 * - Three giant worms (a mix of Dune's ringed sandworms and Tremors' split-jaw Graboids) spawn
 *   outside the city and burrow inward underground. While underground, each pushes up a churning
 *   mound of earth, stamps a persistent raised dirt furrow behind it and throws out quick bursts
 *   of dirt clods and fast-fading dust.
 * - On reaching the city each worm roams for ROAM_TIME (30 s) in game time, alternating between
 *   underground burrowing and high aboveground breach arcs. Each breach and dive stamps a jagged
 *   earth-rimmed hole in the ground.
 * - Movement follows a dense 3D spine history: every body ring threads through the exact tunnel
 *   the head punched, using a twist-free frame in the breach plane.
 * - Destruction along the path:
 *     buildings: targeted buildings are pre-cut (prepare/expect); passing through bites holes via
 *       scBuildings.hit() so they leave craters and collapse just like rocket launcher hits;
 *     gas stations: passing near or beneath a pump/tanker detonates it via scLandmarks.boom();
 *     cars: either devoured into the maw or blown up (wreck / igniteCar);
 *     people & officers: swallowed via skin(…, 'worm') (counted in bodycount); crowds flee (alarm);
 *     props & lamps: knocked over along the furrow and breach holes.
 * - Rocket launcher kill: worms register via scWalk.addTarget() (bullets chip/splash without
 *   killing) and listen to scCore.onDamage() for rocket blasts. A rocket hit blows out 3 rings
 *   around the impact, caps both broken ends with jagged charred/bloody cavity rims and freezes
 *   the worm dead in its exact pose with a visible hole right through its body.
 * - After 30 s the surviving worms finish any active breach, dive underground and burrow away
 *   past the city edge. Click the menu entry again while active to send them away early.
 * - Test hooks: window.scWorms = { start(opts), stop(), kill(i, at), active, worms, stats }.
 */
(function () {
  'use strict';

  // ---- settings (tiles; 1 tile ≈ 20 m; seconds) ----
  const WORMS = 3;                    // number of giant worms summoned
  const ROAM_TIME = 30;               // seconds each worm roams in the city before leaving
  const RADIUS = [0.24, 0.30];        // body radius range (diameter 0.48–0.60 tiles ≈ 10–12 m)
  const SEGMENTS = 38;                // articulated rings behind the head
  const SEG_STEP = 0.145;             // spacing between rings (≈ 5.5 tiles ≈ 110 m long)
  const START_DIST = 10.5;            // spawn distance outside the city box
  const LEAVE_DIST = 11.5;            // burrow this far past the city box when leaving
  const SPEED_UNDER = [1.65, 2.05];   // underground burrow speed (tiles/s)
  const SPEED_AIR = [2.45, 3.05];     // aboveground breach arc speed (tiles/s)
  const BREACH_ARC = [2.4, 4.4];      // horizontal span of a breach arc (tiles)
  const BREACH_HEIGHT = [1.15, 2.35]; // peak height of a breach arc (tiles)
  const BURROW_DIST = [1.8, 3.6];     // underground travel between breaches (tiles)
  const CRATER_RADIUS = 0.27;         // hole radius bitten in buildings (like rocket launcher)
  const BUILDING_HIT_STEP = 0.36;     // distance between bites while ploughing through one building
  const CAR_EXPLODE_CHANCE = 0.58;    // share of hit cars that explode instead of being swallowed
  const CAP_BREACHES = 220;           // max ground breach/dive hole instances
  const CAP_FURROWS = 950;            // max pushed-up dirt furrow instances
  const GROUND = 0.03;                // city ground level
  const SHAKE = 11;                   // camera shake on breach/kill (pixels)
  const SOUND = true;
  // ---------------------------------------------------

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const C = () => window.scCore;
  const B = () => window.scBuildings;
  const RES = () => window.scResidents;
  const COPS = () => window.scCops;
  const WALK = () => window.scWalk;
  const LAND = () => window.scLandmarks;
  const audioOut = (ctx) => (C() && C().out ? C().out(ctx) : ctx.destination);
  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));

  let K = null, scene = null, ready = false;
  let walkRegistered = false, damageRegistered = false;
  function noSnow(m) { m.defines = { ...(m.defines || {}), SNOW_COVER: '-0.50' }; return m; }
  function groundAt(x, z) {
    const m = window.scMountains;
    const h = m && m.heightAt ? m.heightAt(x, z) : 0;
    return GROUND + Math.max(0, h || 0);
  }

  // ---------- procedural Dune × Tremors geometries ----------
  function makeGeo(P, colors) {
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    if (colors) g.setAttribute('color', new K.Attr(new Float32Array(colors), 3));
    g.computeVertexNormals();
    return g;
  }
  function noise3(x, y, z) {
    return (Math.sin(x * 17.3 + 0.9) + Math.sin(y * 19.1 + x * 6.7) + Math.sin(z * 21.7 + y * 5.3 + 0.5) + Math.sin((x + z) * 29.3)) * 0.25;
  }
  function pushTri(P, Ccol, a, b, c, rgb) {
    P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    Ccol.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
  }
  function hexRgb(hex) { const c = new K.Color(hex); return [c.r, c.g, c.b]; }
  function tint(rgb, f) { return [clamp(rgb[0] * f, 0, 1.4), clamp(rgb[1] * f, 0, 1.4), clamp(rgb[2] * f, 0, 1.4)]; }
  function mixRgb(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }

  // a sculpted, bulbous organic worm ring segment along Z (-0.82 … +0.82), radius ~1
  function ringGeometry() {
    const P = [], Ccol = [], segU = 18;
    const zStops = [-0.82, -0.58, -0.22, 0.22, 0.58, 0.82];
    const rStops = [0.80, 0.96, 1.04, 1.03, 0.94, 0.78];
    const base = hexRgb('#876c50'), dark = hexRgb('#564130'), belly = hexRgb('#ad9374'), seam = hexRgb('#443325');
    const pt = (iz, ju) => {
      const a = (ju / segU) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // slight dorsal ridge crest along +y (Graboid/sandworm armour spine)
      const dorsal = Math.max(0, sa - 0.55) * 0.28;
      const sideRib = Math.cos(a * 6) * 0.025;
      const r = rStops[iz] + (iz >= 1 && iz <= 4 ? dorsal + sideRib : 0);
      const z = zStops[iz];
      return [ca * r, sa * r, z];
    };
    for (let iz = 0; iz < zStops.length - 1; iz++) {
      for (let ju = 0; ju < segU; ju++) {
        const a00 = pt(iz, ju), a01 = pt(iz, ju + 1), a10 = pt(iz + 1, ju), a11 = pt(iz + 1, ju + 1);
        const mx = (a00[0] + a11[0]) * 0.5, my = (a00[1] + a11[1]) * 0.5, mz = (a00[2] + a11[2]) * 0.5;
        let col = my > 0.35 ? mixRgb(base, dark, clamp((my - 0.35) / 0.65, 0, 1))
          : my < -0.3 ? mixRgb(base, belly, clamp((-my - 0.3) / 0.7, 0, 1)) : base;
        if (iz === 0 || iz === zStops.length - 2) col = mixRgb(col, seam, 0.45);
        col = tint(col, 1 + noise3(mx * 1.4, my * 1.4, mz * 2.1) * 0.16);
        pushTri(P, Ccol, a00, a10, a11, col);
        pushTri(P, Ccol, a00, a11, a01, col);
      }
    }
    // subtle armoured dorsal scute spikes on top of the ring
    const scute = hexRgb('#3a2b1f');
    const tip = [0, 1.24, -0.05], fl = [-0.20, 0.98, 0.32], fr = [0.20, 0.98, 0.32], bl = [-0.24, 0.96, -0.36], br = [0.24, 0.96, -0.36];
    pushTri(P, Ccol, fl, fr, tip, scute);
    pushTri(P, Ccol, fr, br, tip, tint(scute, 0.85));
    pushTri(P, Ccol, br, bl, tip, tint(scute, 0.78));
    pushTri(P, Ccol, bl, fl, tip, tint(scute, 0.85));
    return makeGeo(P, Ccol);
  }

  // blasted torn-flesh cavity rim (caps both sides of the hole blown by a rocket; open end at +Z)
  function tornRimGeometry() {
    const P = [], Ccol = [], segU = 18;
    const charred = hexRgb('#231b16'), flesh = hexRgb('#6e1b18'), deep = hexRgb('#220808'), bone = hexRgb('#d4c7ae');
    const jag = Array.from({ length: segU }, (_, i) => 0.12 + 0.24 * Math.abs(Math.sin(i * 3.7 + 1.1)));
    const outer = (z, r, i) => { const a = (i / segU) * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r, z]; };
    for (let i = 0; i < segU; i++) {
      const i1 = (i + 1) % segU;
      const b0 = outer(-0.80, 0.82, i), b1 = outer(-0.80, 0.82, i1);
      const m0 = outer(0.05 + jag[i] * 0.4, 0.98, i), m1 = outer(0.05 + jag[i1] * 0.4, 0.98, i1);
      const e0 = outer(0.32 + jag[i], 0.88, i), e1 = outer(0.32 + jag[i1], 0.88, i1);
      const in0 = outer(0.20 + jag[i] * 0.6, 0.56, i), in1 = outer(0.20 + jag[i1] * 0.6, 0.56, i1);
      const bk0 = outer(-0.55, 0.36, i), bk1 = outer(-0.55, 0.36, i1);
      // charred outer hide
      pushTri(P, Ccol, b0, m0, m1, tint(charred, 1.1)); pushTri(P, Ccol, b0, m1, b1, tint(charred, 1.1));
      pushTri(P, Ccol, m0, e0, e1, charred); pushTri(P, Ccol, m0, e1, m1, charred);
      // torn bloody lip
      pushTri(P, Ccol, e0, in0, in1, flesh); pushTri(P, Ccol, e0, in1, e1, flesh);
      // dark hollow gut interior
      pushTri(P, Ccol, in0, bk0, bk1, deep); pushTri(P, Ccol, in0, bk1, in1, deep);
      // jagged broken rib/tendon shards sticking into the empty blasted hole
      if (i % 3 === 0) {
        const a = ((i + 0.5) / segU) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const pA = [ca * 0.72, sa * 0.72, 0.25], pB = [ca * 0.56 - sa * 0.1, sa * 0.56 + ca * 0.1, 0.22];
        const pC = [ca * 0.56 + sa * 0.1, sa * 0.56 - ca * 0.1, 0.22];
        const tip = [ca * 0.22, sa * 0.22, 0.58 + jag[i] * 0.4];
        pushTri(P, Ccol, pA, pB, tip, bone); pushTri(P, Ccol, pB, pC, tip, tint(bone, 0.85)); pushTri(P, Ccol, pC, pA, tip, bone);
      }
    }
    return makeGeo(P, Ccol);
  }

  // Dune × Tremors head: armored hood, deep dark gullet, two concentric rows of inward teeth + inner tongues
  function headGeometry() {
    const P = [], Ccol = [], segU = 20;
    const hide = hexRgb('#7a6047'), armor = hexRgb('#4e3b2b'), lip = hexRgb('#7a2d26'), throat = hexRgb('#1a0808'), tooth = hexRgb('#f2e9d6');
    const rings = [
      [-0.45, 0.88, hide],
      [-0.10, 1.08, armor],
      [0.28, 1.12, armor],
      [0.54, 0.96, hide],
      [0.60, 0.80, lip],
      [0.42, 0.66, throat],
      [-0.25, 0.26, throat],
    ];
    const pt = (ir, ju) => {
      const [z, r] = rings[ir], a = (ju / segU) * Math.PI * 2;
      const ridge = (ir === 1 || ir === 2) ? 1 + 0.06 * Math.cos(a * 6) : 1;
      return [Math.cos(a) * r * ridge, Math.sin(a) * r * ridge, z];
    };
    for (let ir = 0; ir < rings.length - 1; ir++) {
      for (let ju = 0; ju < segU; ju++) {
        const a00 = pt(ir, ju), a01 = pt(ir, ju + 1), a10 = pt(ir + 1, ju), a11 = pt(ir + 1, ju + 1);
        const col = tint(rings[ir + 1][2], 0.92 + 0.16 * noise3(a00[0] * 2, a00[1] * 2, a00[2] * 2));
        pushTri(P, Ccol, a00, a10, a11, col);
        pushTri(P, Ccol, a00, a11, a01, col);
      }
    }
    // close the very back of the throat
    const back = [0, 0, -0.32];
    for (let ju = 0; ju < segU; ju++) pushTri(P, Ccol, pt(rings.length - 1, ju), back, pt(rings.length - 1, ju + 1), throat);

    // Dune-style inward-curving tooth rings lining the gullet
    const addToothRing = (count, zBase, rBase, rTip, zTip, w) => {
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + (count === 10 ? 0.18 : 0);
        const ca = Math.cos(a), sa = Math.sin(a), tx = -sa, ty = ca;
        const bL = [ca * rBase + tx * w, sa * rBase + ty * w, zBase];
        const bR = [ca * rBase - tx * w, sa * rBase - ty * w, zBase];
        const bB = [ca * (rBase + w * 0.9), sa * (rBase + w * 0.9), zBase - w * 1.1];
        const tp = [ca * rTip, sa * rTip, zTip];
        pushTri(P, Ccol, bL, bR, tp, tooth);
        pushTri(P, Ccol, bR, bB, tp, tint(tooth, 0.82));
        pushTri(P, Ccol, bB, bL, tp, tint(tooth, 0.88));
      }
    };
    addToothRing(14, 0.52, 0.78, 0.44, 0.62, 0.075);
    addToothRing(10, 0.28, 0.62, 0.28, 0.34, 0.065);
    return makeGeo(P, Ccol);
  }

  // Tremors-style split beak-mandible (hinged at origin, local +X = outward, +Z = forward, ±Y = width)
  function jawGeometry() {
    const P = [], Ccol = [];
    const armor = hexRgb('#443324'), tipCol = hexRgb('#2a1f16'), inner = hexRgb('#752c25'), fang = hexRgb('#ebe1cc');
    // cross sections along z: [z, outerX, innerX, halfW]
    const sec = [
      [0.00, 0.22, -0.06, 0.56],
      [0.34, 0.24, 0.00, 0.46],
      [0.68, 0.12, 0.02, 0.24],
      [0.92, -0.05, -0.06, 0.04],
    ];
    for (let i = 0; i < sec.length - 1; i++) {
      const [z0, ox0, ix0, w0] = sec[i], [z1, ox1, ix1, w1] = sec[i + 1];
      const oL0 = [ox0 * 0.7, w0, z0], oR0 = [ox0 * 0.7, -w0, z0], oC0 = [ox0, 0, z0];
      const oL1 = [ox1 * 0.7, w1, z1], oR1 = [ox1 * 0.7, -w1, z1], oC1 = [ox1, 0, z1];
      const iL0 = [ix0, w0 * 0.85, z0], iR0 = [ix0, -w0 * 0.85, z0], iC0 = [ix0 - 0.04, 0, z0];
      const iL1 = [ix1, w1 * 0.85, z1], iR1 = [ix1, -w1 * 0.85, z1], iC1 = [ix1 - 0.04, 0, z1];
      const oc = i === sec.length - 2 ? tipCol : armor;
      // outer armored shell (two angled facets)
      pushTri(P, Ccol, oL0, oC0, oC1, oc); pushTri(P, Ccol, oL0, oC1, oL1, oc);
      pushTri(P, Ccol, oC0, oR0, oR1, tint(oc, 0.92)); pushTri(P, Ccol, oC0, oR1, oC1, tint(oc, 0.92));
      // inner fleshy mouth surface
      pushTri(P, Ccol, iC0, iL0, iL1, inner); pushTri(P, Ccol, iC0, iL1, iC1, inner);
      pushTri(P, Ccol, iR0, iC0, iC1, tint(inner, 0.9)); pushTri(P, Ccol, iR0, iC1, iR1, tint(inner, 0.9));
      // side rims
      pushTri(P, Ccol, iL0, oL0, oL1, tint(armor, 0.8)); pushTri(P, Ccol, iL0, oL1, iL1, tint(armor, 0.8));
      pushTri(P, Ccol, oR0, iR0, iR1, tint(armor, 0.8)); pushTri(P, Ccol, oR0, iR1, oR1, tint(armor, 0.8));
    }
    // inner fangs along the beak edges
    const fangs = [[0.22, 0.38], [0.22, -0.38], [0.50, 0.26], [0.50, -0.26], [0.76, 0]];
    for (const [fz, fy] of fangs) {
      const a = [0.02, fy - 0.05, fz - 0.05], b = [0.02, fy + 0.05, fz - 0.05], c = [0.02, fy, fz + 0.07];
      const tp = [-0.22, fy * 0.7, fz + 0.05];
      pushTri(P, Ccol, a, b, tp, fang); pushTri(P, Ccol, b, c, tp, tint(fang, 0.86)); pushTri(P, Ccol, c, a, tp, fang);
    }
    return makeGeo(P, Ccol);
  }

  // short writhing Tremors tongue-tentacle inside the throat
  function tongueGeometry() {
    const P = [], Ccol = [], col = hexRgb('#87302a'), tipC = hexRgb('#4a1916');
    const sec = [[0, 0.10], [0.25, 0.075], [0.52, 0.045], [0.74, 0.01]];
    for (let i = 0; i < sec.length - 1; i++) {
      const [z0, r0] = sec[i], [z1, r1] = sec[i + 1], c = i === sec.length - 2 ? tipC : col;
      for (let k = 0; k < 6; k++) {
        const a0 = (k / 6) * Math.PI * 2, a1 = ((k + 1) / 6) * Math.PI * 2;
        const p00 = [Math.cos(a0) * r0, Math.sin(a0) * r0, z0], p01 = [Math.cos(a1) * r0, Math.sin(a1) * r0, z0];
        const p10 = [Math.cos(a0) * r1, Math.sin(a0) * r1, z1], p11 = [Math.cos(a1) * r1, Math.sin(a1) * r1, z1];
        pushTri(P, Ccol, p00, p10, p11, c); pushTri(P, Ccol, p00, p11, p01, c);
      }
    }
    return makeGeo(P, Ccol);
  }

  // breach/dive hole: pitch-black tunnel pit ringed by jagged upturned earth clods (radius 1, height 1)
  function breachGeometry() {
    const P = [], Ccol = [], seg = 24;
    const rings = [
      [0.00, 0.005, '#0b0807'],
      [0.62, 0.015, '#120d0a'],
      [0.84, 0.42, '#3d2e22'],
      [1.04, 1.00, '#5a4533'],
      [1.28, 0.52, '#69533f'],
      [1.56, 0.08, '#4e3e2f'],
      [1.82, 0.00, '#5d4d3d'],
    ];
    const jag = Array.from({ length: seg }, (_, i) => 0.72 + 0.56 * Math.abs(Math.sin(i * 4.3 + 0.7)));
    const pt = (r, k) => {
      const a = (k / seg) * Math.PI * 2, [rad, h] = rings[r];
      const f = (r === 2 || r === 3 || r === 4) ? jag[k % seg] : 1;
      const rf = (r >= 2 && r <= 5) ? 0.92 + 0.16 * Math.sin(k * 3.1) : 1;
      return [Math.cos(a) * rad * rf, h * f, Math.sin(a) * rad * rf];
    };
    const cols = rings.map((r) => hexRgb(r[2]));
    for (let r = 0; r < rings.length - 1; r++) {
      for (let k = 0; k < seg; k++) {
        const p00 = pt(r, k), p01 = pt(r, k + 1), p10 = pt(r + 1, k), p11 = pt(r + 1, k + 1);
        const col = tint(cols[r + 1], 0.9 + 0.2 * ((k * 7 + r * 3) % 5) / 4);
        pushTri(P, Ccol, p00, p11, p10, col);
        pushTri(P, Ccol, p00, p01, p11, col);
      }
    }
    return makeGeo(P, Ccol);
  }

  // pushed-up earth mound / furrow clod (lumpy dome of displaced soil, unit radius, height ~0.5)
  function moundGeometry() {
    const P = [], Ccol = [], segU = 14, segV = 5;
    const dirt = [hexRgb('#574331'), hexRgb('#473526'), hexRgb('#69533d'), hexRgb('#3b2c20')];
    const pt = (iv, ju) => {
      const th = (iv / segV) * (Math.PI * 0.5), a = (ju / segU) * Math.PI * 2;
      const r0 = Math.sin(th), y0 = Math.cos(th);
      const bump = 1 + 0.24 * Math.sin(ju * 3.1 + iv * 2.3) * Math.cos(ju * 1.9 - iv);
      // slightly elongated along Z so it reads as a plowed ridge
      return [Math.cos(a) * r0 * bump, Math.max(0, y0 * 0.55 * (0.85 + 0.3 * bump)), Math.sin(a) * r0 * 1.25 * bump];
    };
    for (let iv = 0; iv < segV; iv++) {
      for (let ju = 0; ju < segU; ju++) {
        const p00 = pt(iv, ju), p01 = pt(iv, ju + 1), p10 = pt(iv + 1, ju), p11 = pt(iv + 1, ju + 1);
        const col = tint(dirt[(iv * 5 + ju * 3) % dirt.length], iv < 2 ? 0.88 : 1.04);
        if (iv > 0) pushTri(P, Ccol, p00, p01, p11, col);
        pushTri(P, Ccol, p00, p11, p10, col);
      }
    }
    return makeGeo(P, Ccol);
  }

  // ---------- scene pools & setup ----------
  let ringGeo = null, rimGeo = null, headGeo = null, jawGeo = null, tongueGeo = null, breachGeo = null, moundGeo = null;
  let bodyMat = null, dirtMat = null;
  let segMesh = null, rimMesh = null, breachMesh = null, furrowMesh = null;
  let breachN = 0, furrowN = 0;
  let noLightShadow = null;
  const MAX_SEG_SLOTS = WORMS * SEGMENTS * 3; // allow extra dead worms across multiple waves
  const MAX_RIM_SLOTS = WORMS * 16;

  function ensure() {
    if (ready) return true;
    const c = C();
    K = c && c.classes && c.classes();
    if (!K || !K.Instanced || !K.Geometry || !K.Attr || !K.Color || !K.Lambert || !K.Basic || !K.Mesh || !K.Object3D || !c.scene) return false;
    scene = c.scene;

    ringGeo = ringGeometry();
    rimGeo = tornRimGeometry();
    headGeo = headGeometry();
    jawGeo = jawGeometry();
    tongueGeo = tongueGeometry();
    breachGeo = breachGeometry();
    moundGeo = moundGeometry();

    bodyMat = noSnow(new K.Lambert({ vertexColors: true, side: 2 }));
    dirtMat = noSnow(new K.Lambert({ vertexColors: true, side: 2 }));
    noLightShadow = new K.Basic({ colorWrite: false, depthWrite: false });

    const makeInst = (name, geo, mat, cap, shadow) => {
      const m = new K.Instanced(geo, mat, cap);
      m.frustumCulled = false; m.name = name;
      m.userData.scWorm = true; m.userData.scPuff = true;
      if (shadow) { m.castShadow = true; m.receiveShadow = true; m.customDistanceMaterial = noLightShadow; }
      else { m.receiveShadow = true; }
      m.instanceMatrix.array.fill(0); m.count = 0;
      scene.add(m);
      return m;
    };
    segMesh = makeInst('sc-worm-segs', ringGeo, bodyMat, MAX_SEG_SLOTS, true);
    rimMesh = makeInst('sc-worm-rims', rimGeo, bodyMat, MAX_RIM_SLOTS, true);
    breachMesh = makeInst('sc-worm-breaches', breachGeo, dirtMat, CAP_BREACHES, false);
    furrowMesh = makeInst('sc-worm-furrows', moundGeo, dirtMat, CAP_FURROWS, false);

    c.onFrame(step);
    hookDamage();
    hookWalk();
    ready = true;
    return true;
  }

  function stampBreach(x, z, r) {
    if (!breachMesh) return;
    const i = breachN % CAP_BREACHES; breachN++;
    const a = Math.random() * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const rr = r * rnd(1.08, 1.32), h = r * rnd(0.55, 0.85), gy = groundAt(x, z);
    const m = breachMesh.instanceMatrix.array, o = i * 16;
    m.set([ca * rr, 0, -sa * rr, 0, 0, h, 0, 0, sa * rr, 0, ca * rr, 0, x, gy + 0.012, z, 1], o);
    breachMesh.count = Math.min(CAP_BREACHES, breachN);
    breachMesh.instanceMatrix.needsUpdate = true;
  }

  function stampFurrow(x, z, heading, r) {
    if (!furrowMesh) return;
    const i = furrowN % CAP_FURROWS; furrowN++;
    const a = heading + rnd(-0.22, 0.22), ca = Math.cos(a), sa = Math.sin(a);
    const sx = r * rnd(0.95, 1.35), sy = r * rnd(0.45, 0.75), sz = r * rnd(0.9, 1.3), gy = groundAt(x, z);
    const m = furrowMesh.instanceMatrix.array, o = i * 16;
    // local +Z = forward (cos(heading), sin(heading))
    const fx = ca, fz = sa, rx = sa, rz = -ca;
    m.set([rx * sx, 0, rz * sx, 0, 0, sy, 0, 0, fx * sz, 0, fz * sz, 0, x, gy + 0.008, z, 1], o);
    furrowMesh.count = Math.min(CAP_FURROWS, furrowN);
    furrowMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- quick, punchy particles & dust (high energy, short life so view stays clear) ----------
  const DIRT_COLS = ['#4a3727', '#382a1e', '#66503b', '#78624d', '#2e231a'];
  const STONE_COLS = ['#8c867e', '#6f6a63', '#a39c92', '#595550'];
  const GORE_COLS = ['#6b1414', '#4d0f0f', '#8c221b', '#3a2419', '#241712'];

  function burstDirt(x, y, z, r, intensity = 1) {
    const c = C(); if (!c) return;
    const nBits = Math.round(14 * intensity);
    if (c.bits) {
      for (let k = 0; k < nBits; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.45, 2.2) * (0.6 + intensity * 0.5);
        c.bits(x + rnd(-r * 0.5, r * 0.5), y + 0.04, z + rnd(-r * 0.5, r * 0.5), {
          vx: Math.cos(a) * sp, vy: rnd(0.8, 2.6) * (0.6 + intensity * 0.5), vz: Math.sin(a) * sp,
          size: rnd(0.022, 0.068) * (r / 0.27), life: rnd(0.75, 1.45),
          color: DIRT_COLS[(Math.random() * DIRT_COLS.length) | 0], g: 4.2, drag: 0.35, bounce: 0.2, spin: rnd(4, 12), hold: 0.55,
        });
      }
    }
    if (c.smoke) {
      const nDust = Math.round(9 * intensity);
      for (let k = 0; k < nDust; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.35, 1.35) * (0.6 + intensity * 0.45);
        c.smoke('dust', x + Math.cos(a) * r * 0.4, y + 0.04, z + Math.sin(a) * r * 0.4, {
          vx: Math.cos(a) * sp, vy: rnd(0.15, 0.65) * intensity, vz: Math.sin(a) * sp,
          size: rnd(0.06, 0.12) * (r / 0.27), grow: rnd(2.2, 3.4), life: rnd(0.95, 1.75),
          drag: 2.2, flat: 1.45, rise: 0.05, alpha: 0.68, hold: 0.25, color: '#786550',
        });
      }
    }
  }

  function burrowSpray(x, y, z, heading, r) {
    const c = C(); if (!c) return;
    if (c.bits) {
      for (let k = 0; k < 4; k++) {
        const side = (Math.random() < 0.5 ? -1 : 1) * rnd(0.6, 1.5);
        const fx = Math.cos(heading), fz = Math.sin(heading), rx = fz, rz = -fx;
        c.bits(x + rx * rnd(-r * 0.6, r * 0.6), y + 0.04, z + rz * rnd(-r * 0.6, r * 0.6), {
          vx: rx * side + fx * rnd(-0.3, 0.5), vy: rnd(0.55, 1.55), vz: rz * side + fz * rnd(-0.3, 0.5),
          size: rnd(0.02, 0.052), life: rnd(0.55, 1.05),
          color: DIRT_COLS[(Math.random() * DIRT_COLS.length) | 0], g: 4.5, drag: 0.3, bounce: 0.2, spin: rnd(5, 14), hold: 0.5,
        });
      }
    }
    if (c.smoke) {
      for (let k = 0; k < 2; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.25, 0.75);
        c.smoke('dust', x + rnd(-r * 0.4, r * 0.4), y + 0.04, z + rnd(-r * 0.4, r * 0.4), {
          vx: Math.cos(a) * sp, vy: rnd(0.12, 0.38), vz: Math.sin(a) * sp,
          size: rnd(0.055, 0.095), grow: rnd(2.0, 2.8), life: rnd(0.75, 1.3),
          drag: 2.3, flat: 1.5, rise: 0.04, alpha: 0.6, hold: 0.2, color: '#7c6954',
        });
      }
    }
  }

  function buildingSpray(x, y, z, r) {
    const c = C(); if (!c) return;
    if (c.bits) {
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.5, 2.1);
        c.bits(x + rnd(-r * 0.4, r * 0.4), y + rnd(-r * 0.3, r * 0.3), z + rnd(-r * 0.4, r * 0.4), {
          vx: Math.cos(a) * sp, vy: rnd(0.3, 1.8), vz: Math.sin(a) * sp,
          size: rnd(0.02, 0.055), life: rnd(0.85, 1.6),
          color: STONE_COLS[(Math.random() * STONE_COLS.length) | 0], g: 3.6, drag: 0.35, bounce: 0.25, spin: rnd(4, 12), hold: 0.6,
        });
      }
    }
    if (c.smoke) {
      for (let k = 0; k < 7; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.3, 1.1);
        c.smoke('dust', x + rnd(-0.1, 0.1), y + rnd(-0.1, 0.1), z + rnd(-0.1, 0.1), {
          vx: Math.cos(a) * sp, vy: rnd(-0.1, 0.45), vz: Math.sin(a) * sp,
          size: rnd(0.07, 0.13), grow: rnd(2.2, 3.2), life: rnd(1.0, 1.85),
          drag: 1.9, rise: 0.04, alpha: 0.65, hold: 0.25,
        });
      }
    }
  }

  function goreBurst(x, y, z, r, big = true) {
    const c = C(); if (!c) return;
    const count = big ? 48 : 8;
    if (c.bits) {
      for (let k = 0; k < count; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.5, big ? 3.0 : 1.3);
        c.bits(x + rnd(-r * 0.4, r * 0.4), y + rnd(-r * 0.3, r * 0.3), z + rnd(-r * 0.4, r * 0.4), {
          vx: Math.cos(a) * sp, vy: rnd(0.4, big ? 2.8 : 1.1), vz: Math.sin(a) * sp,
          size: rnd(big ? 0.028 : 0.014, big ? 0.085 : 0.035), life: rnd(0.9, big ? 2.2 : 0.9),
          color: GORE_COLS[(Math.random() * GORE_COLS.length) | 0], g: 3.8, drag: 0.3, bounce: 0.18, spin: rnd(5, 14), hold: 0.65,
        });
      }
    }
    if (c.smoke && big) {
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * Math.PI * 2, sp = rnd(0.3, 1.2);
        c.smoke('blacksmoke', x + rnd(-0.15, 0.15), y + rnd(-0.1, 0.15), z + rnd(-0.15, 0.15), {
          vx: Math.cos(a) * sp, vy: rnd(0.3, 1.1), vz: Math.sin(a) * sp,
          size: rnd(0.08, 0.15), grow: rnd(2.6, 3.8), life: rnd(1.3, 2.3), drag: 1.6, rise: 0.18, alpha: 0.72, hold: 0.3,
        });
      }
    }
  }

  // ---------- worm creation & rendering ----------
  const worms = [];          // active AND dead (frozen) worms
  let waveActive = false;
  let segPoolCursor = 0;
  let rimPoolCursor = 0;
  let stats = { devouredPeople: 0, devouredCars: 0, explodedCars: 0, explodedPumps: 0, buildingHits: 0, breaches: 0, killedWorms: 0 };

  function makeHeadObj(r) {
    const root = new K.Object3D();
    root.matrixAutoUpdate = false;
    root.name = 'sc-worm-head';
    root.userData.scWorm = true;
    const hood = new K.Mesh(headGeo, bodyMat);
    hood.castShadow = true; hood.receiveShadow = true; hood.customDistanceMaterial = noLightShadow;
    root.add(hood);

    const jaws = [];
    for (let j = 0; j < 3; j++) {
      const a = Math.PI * 0.5 + (j * Math.PI * 2) / 3;
      const pivot = new K.Object3D();
      pivot.position.set(Math.cos(a) * 0.84, Math.sin(a) * 0.84, 0.46);
      pivot.rotation.z = a;
      const hinge = new K.Object3D();
      const mesh = new K.Mesh(jawGeo, bodyMat);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.customDistanceMaterial = noLightShadow;
      hinge.add(mesh);
      pivot.add(hinge);
      root.add(pivot);
      jaws.push(hinge);
    }

    const tongues = [];
    for (let t = 0; t < 3; t++) {
      const a = (t * Math.PI * 2) / 3 + 0.4;
      const tg = new K.Mesh(tongueGeo, bodyMat);
      tg.position.set(Math.cos(a) * 0.24, Math.sin(a) * 0.24, -0.05);
      root.add(tg);
      tongues.push({ m: tg, phase: t * 2.1 });
    }
    scene.add(root);
    return { root, jaws, tongues, r };
  }

  function makeMoundObj() {
    const grp = new K.Object3D();
    grp.name = 'sc-worm-mound';
    grp.userData.scWorm = true;
    const m1 = new K.Mesh(moundGeo, dirtMat);
    m1.receiveShadow = true;
    const m2 = new K.Mesh(moundGeo, dirtMat);
    m2.scale.set(0.75, 0.72, 0.8); m2.position.set(0, 0, -0.68); m2.rotation.y = 1.1;
    m2.receiveShadow = true;
    grp.add(m1); grp.add(m2);
    grp.visible = false;
    scene.add(grp);
    return grp;
  }

  // twist-free orthonormal basis [right, up, fwd] in the vertical breach plane of heading
  function basisOf(fx, fy, fz, heading) {
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    // horizontal right of heading (cos h, 0, sin h) is (sin h, 0, -cos h)
    let sx = Math.sin(heading), sy = 0, sz = -Math.cos(heading);
    const dot = sx * fx + sy * fy + sz * fz;
    let rx = sx - fx * dot, ry = sy - fy * dot, rz = sz - fz * dot;
    let rl = Math.hypot(rx, ry, rz);
    if (rl < 1e-4) { rx = 1; ry = 0; rz = 0; rl = 1; }
    rx /= rl; ry /= rl; rz /= rl;
    // up = fwd × right (right-handed: right × up = fwd)
    const ux = fy * rz - fz * ry, uy = fz * rx - fx * rz, uz = fx * ry - fy * rx;
    return [rx, ry, rz, ux, uy, uz, fx, fy, fz];
  }

  function writeMat(arr, off, b, sx, sy, sz, px, py, pz) {
    arr[off] = b[0] * sx; arr[off + 1] = b[1] * sx; arr[off + 2] = b[2] * sx; arr[off + 3] = 0;
    arr[off + 4] = b[3] * sy; arr[off + 5] = b[4] * sy; arr[off + 6] = b[5] * sy; arr[off + 7] = 0;
    arr[off + 8] = b[6] * sz; arr[off + 9] = b[7] * sz; arr[off + 10] = b[8] * sz; arr[off + 11] = 0;
    arr[off + 12] = px; arr[off + 13] = py; arr[off + 14] = pz; arr[off + 15] = 1;
  }

  // ---------- city bounds & target picking ----------
  function cityBox() {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, top = 0.8;
    const b = B(), all = b && b.list ? b.list() : [];
    for (const d of all) {
      x0 = Math.min(x0, d.x0); x1 = Math.max(x1, d.x1);
      z0 = Math.min(z0, d.z0); z1 = Math.max(z1, d.z1);
      top = Math.max(top, d.top || 0.8);
    }
    const city = C() && C().city;
    if (city && Array.isArray(city.roads)) {
      for (const key of city.roads) {
        if (typeof key !== 'string') continue;
        const parts = key.split(',');
        const x = Number(parts[0]), z = Number(parts[1]);
        if (isFinite(x) && isFinite(z)) {
          x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1);
          z0 = Math.min(z0, z); z1 = Math.max(z1, z + 1);
        }
      }
    }
    if (isFinite(x0)) return { x0, x1, z0, z1, top };
    return { x0: -5, x1: 5, z0: -5, z1: 5, top: 1 };
  }

  function insideBox(x, z, box, pad = 0) {
    return x >= box.x0 - pad && x <= box.x1 + pad && z >= box.z0 - pad && z <= box.z1 + pad;
  }

  function pickTarget(w, box, opts) {
    if (opts && opts.at && w.breaches === 0) {
      return { x: opts.at[0], z: opts.at[1], bd: null, top: 1.0, kind: 'forced' };
    }
    const others = worms.filter((o) => o !== w && !o.dead && o.target).map((o) => o.target);
    const farFromOthers = (x, z) => others.every((t) => Math.hypot(t.x - x, t.z - z) > 2.0);

    // 25% chance to seek an intact petrol station if one exists (and not already targeted)
    const land = LAND();
    if (land && land.pumps && Math.random() < 0.28) {
      const okPumps = land.pumps().filter((p) => p.state === 'ok');
      if (okPumps.length) {
        const cand = okPumps[(Math.random() * okPumps.length) | 0];
        if (farFromOthers(cand.x, cand.z)) return { x: cand.x, z: cand.z, bd: null, top: 0.9, kind: 'petrol' };
      }
    }

    // 65% chance to target a standing building
    const b = B(), list = b && b.list ? b.list().filter((bd) => b.alive(bd)) : [];
    if (list.length && Math.random() < 0.72) {
      for (let tries = 0; tries < 14; tries++) {
        const bd = list[(Math.random() * list.length) | 0];
        const d = Math.hypot(bd.cx - w.x, bd.cz - w.z);
        if (tries < 10 && (d < 1.2 || !farFromOthers(bd.cx, bd.cz))) continue;
        // pre-cut so there is no hitch when the worm smashes through
        try { if (b.prepare) b.prepare(bd); } catch {}
        return { x: bd.cx, z: bd.cz, bd, top: bd.top || 1.0, kind: 'building' };
      }
    }

    // otherwise a lively point inside the city (preferring roads/traffic if present)
    const tc = C() && C().traffic ? C().traffic() : [];
    const liveCars = tc.filter((car) => car && !car.scTaken && insideBox(car.x, car.z, box, 0.5));
    if (liveCars.length && Math.random() < 0.55) {
      const car = liveCars[(Math.random() * liveCars.length) | 0];
      return { x: car.x, z: car.z, bd: null, top: 0.9, kind: 'car' };
    }
    return { x: rnd(box.x0, box.x1), z: rnd(box.z0, box.z1), bd: null, top: 0.9, kind: 'ground' };
  }

  function spawnWorm(idx, total, box, opts) {
    const cx = (box.x0 + box.x1) * 0.5, cz = (box.z0 + box.z1) * 0.5;
    const rx = Math.max(2.5, (box.x1 - box.x0) * 0.5), rz = Math.max(2.5, (box.z1 - box.z0) * 0.5);
    const baseAngle = (opts && opts.azimuth !== undefined ? opts.azimuth : Math.random() * Math.PI * 2);
    const angle = baseAngle + (idx / total) * Math.PI * 2 + rnd(-0.32, 0.32);
    const startDist = opts && opts.startDist !== undefined ? opts.startDist : START_DIST;
    const sx = cx + Math.cos(angle) * (rx + startDist + rnd(-0.8, 1.2));
    const sz = cz + Math.sin(angle) * (rz + startDist + rnd(-0.8, 1.2));
    const r = rnd(RADIUS[0], RADIUS[1]);
    const segStep = SEG_STEP * (r / 0.27);
    const entryX = opts && opts.at ? opts.at[0] + rnd(-0.8, 0.8) : clamp(cx + Math.cos(angle) * (rx * 0.65), box.x0 + 0.4, box.x1 - 0.4);
    const entryZ = opts && opts.at ? opts.at[1] + rnd(-0.8, 0.8) : clamp(cz + Math.sin(angle) * (rz * 0.65), box.z0 + 0.4, box.z1 - 0.4);
    const heading = Math.atan2(entryZ - sz, entryX - sx);
    const sy = groundAt(sx, sz) - r * 1.35;

    // pre-fill trail straight behind the starting position underground
    const trail = [];
    const totalLen = (SEGMENTS + 4) * segStep;
    const trailStep = 0.06;
    const nPts = Math.ceil(totalLen / trailStep) + 2;
    for (let k = nPts; k >= 0; k--) {
      const dist = k * trailStep;
      const px = sx - Math.cos(heading) * dist, pz = sz - Math.sin(heading) * dist;
      trail.push({ x: px, y: groundAt(px, pz) - r * 1.35, z: pz, h: heading });
    }

    const segBase = segPoolCursor;
    segPoolCursor = (segPoolCursor + SEGMENTS) % MAX_SEG_SLOTS;

    const w = {
      id: worms.length,
      r, segStep, segBase,
      x: sx, y: sy, z: sz,
      fx: Math.cos(heading), fy: 0, fz: Math.sin(heading),
      heading,
      state: 'approach',          // 'approach' | 'burrow' | 'breach' | 'leave' | 'dead'
      dead: false,
      gone: false,
      roamT: 0,
      roamLimit: (opts && opts.roamTime) || ROAM_TIME,
      age: 0,
      weavePhase: rnd(0, Math.PI * 2),
      speedUnder: rnd(SPEED_UNDER[0], SPEED_UNDER[1]),
      speedAir: rnd(SPEED_AIR[0], SPEED_AIR[1]),
      target: { x: entryX, z: entryZ, bd: null, top: 1.0, kind: 'entry' },
      burrowLeft: 0,
      arc: null,                  // { x0, z0, x1, z1, y0, y1, H, len, s, heading }
      trail,
      segs: new Array(SEGMENTS),  // cached world positions [{ x, y, z, r, visible }] for collision & raycast
      blown: new Set(),           // segment indices blown completely away by rockets
      rims: new Map(),            // segIndex → { slot, flip } for charred/bloody rim caps
      jawOpen: 0,
      furrowAcc: 0, sprayAcc: 0, alarmAcc: 0, hurtCooldown: 0,
      breaches: 0,
      lastBiteAt: null,
      head: makeHeadObj(r),
      mound: makeMoundObj(),
      box, opts,
    };
    worms.push(w);
    return w;
  }

  // ---------- breach planning ----------
  function startBreach(w) {
    const t = w.target || pickTarget(w, w.box, w.opts);
    const dx = t.x - w.x, dz = t.z - w.z, dist = Math.hypot(dx, dz);
    const heading = dist > 0.1 ? Math.atan2(dz, dx) : w.heading;
    const minSpan = Math.max(BREACH_ARC[0], dist * 1.45);
    const len = clamp(Math.max(minSpan, rnd(BREACH_ARC[0], BREACH_ARC[1])), BREACH_ARC[0], BREACH_ARC[1] + 1.0);
    const x0 = w.x, z0 = w.z;
    const x1 = x0 + Math.cos(heading) * len, z1 = z0 + Math.sin(heading) * len;
    const y0 = groundAt(x0, z0), y1 = groundAt(x1, z1);
    const bTop = t.bd ? (t.bd.top || 1.0) : (t.top || 0.9);
    // arch through building floors or over streets
    const H = t.bd
      ? clamp(rnd(Math.max(0.75, bTop * 0.45), Math.max(1.25, bTop + 0.45)), 0.95, BREACH_HEIGHT[1] + 0.35)
      : rnd(BREACH_HEIGHT[0], BREACH_HEIGHT[1]);

    // refine target building around the expected breach entry point (just like rocket launcher!)
    const b = B();
    if (b && t.bd && b.alive(t.bd)) {
      const midY = Math.min(bTop - 0.1, Math.max(0.2, H * 0.7));
      try {
        if (b.expect) b.expect({ x: t.x, y: midY, z: t.z }, CRATER_RADIUS, { dir: { x: Math.cos(heading), y: 0.2, z: Math.sin(heading) }, prio: 'fire' });
        else if (b.prepare) b.prepare(t.bd);
      } catch {}
    }

    w.state = 'breach';
    w.heading = heading;
    w.arc = { x0, z0, x1, z1, y0, y1, H, len, s: 0, heading };
    w.lastBiteAt = null;
    w.breaches++;
    stats.breaches++;

    stampBreach(x0, z0, w.r);
    burstDirt(x0, y0, z0, w.r, 1.35);
    disturbGround(x0, z0, w.r * 2.2, true);
    shake(SHAKE * 0.85, { x: x0, z: z0 });
    playSound('breach', { x: x0, z: z0 });
  }

  function startBurrow(w) {
    w.state = 'burrow';
    w.arc = null;
    w.target = pickTarget(w, w.box, w.opts);
    w.burrowLeft = rnd(BURROW_DIST[0], BURROW_DIST[1]);
  }

  function startLeave(w) {
    if (w.dead || w.gone) return;
    w.state = 'leave';
    w.arc = null;
    const cx = (w.box.x0 + w.box.x1) * 0.5, cz = (w.box.z0 + w.box.z1) * 0.5;
    let dx = w.x - cx, dz = w.z - cz;
    if (Math.hypot(dx, dz) < 0.4) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); }
    const a = Math.atan2(dz, dx);
    w.heading = a;
    w.leaveHeading = a;
  }

  // ---------- destruction: buildings, pumps, cars, people, props ----------
  let bdCache = [], bdCacheAt = -1;
  function standingBuildings(now) {
    const b = B(); if (!b) return [];
    if (now - bdCacheAt > 250) { bdCache = b.list(); bdCacheAt = now; }
    return bdCache;
  }

  // check if the worm's head is piercing a building → bite holes & trigger rocket-like collapse
  function chewBuildings(w, now) {
    const b = B(); if (!b) return;
    const list = standingBuildings(now);
    const hx = w.x, hy = w.y, hz = w.z, hr = w.r * 0.92;
    if (w.lastBiteAt && Math.hypot(hx - w.lastBiteAt.x, hy - w.lastBiteAt.y, hz - w.lastBiteAt.z) < BUILDING_HIT_STEP) return;

    for (const bd of list) {
      if (!b.alive(bd)) continue;
      if (hx + hr < bd.x0 || hx - hr > bd.x1 || hz + hr < bd.z0 || hz - hr > bd.z1 || hy - hr > bd.top) continue;
      let hitBox = null;
      for (const bx of bd.boxes) {
        if (hx + hr >= bx.x0 && hx - hr <= bx.x1 && hz + hr >= bx.z0 && hz - hr <= bx.z1 && hy + hr >= bx.y0 && hy - hr <= bx.y1) {
          hitBox = bx; break;
        }
      }
      if (!hitBox) continue;

      const px = clamp(hx, hitBox.x0, hitBox.x1);
      const py = clamp(hy, Math.max(GROUND + 0.08, hitBox.y0 + 0.05), hitBox.y1 - 0.03);
      const pz = clamp(hz, hitBox.z0, hitBox.z1);
      // normal pointing back toward where the worm came from
      const nx = -w.fx, ny = -w.fy * 0.4, nz = -w.fz, nl = Math.hypot(nx, ny, nz) || 1;
      const n = { x: nx / nl, y: ny / nl, z: nz / nl };
      try {
        b.hit(bd, { x: px, y: py, z: pz }, n, { radius: Math.max(CRATER_RADIUS, w.r * 1.05), count: 2 });
        stats.buildingHits++;
        w.lastBiteAt = { x: hx, y: hy, z: hz };
        buildingSpray(px, py, pz, w.r);
        shake(SHAKE * 0.45, { x: px, z: pz });
        playSound('crunch', { x: px, z: pz });
      } catch (err) { console.warn('[worms] building hit', err); }
      break;
    }
  }

  // gas stations: explode immediately when hit by a worm (aboveground OR underground!)
  function hitPumps(x, z, r) {
    const land = LAND(); if (!land || !land.pumps || !land.boom) return;
    const reach = r + 0.48;
    try {
      for (const p of land.pumps()) {
        if (p.state !== 'ok' && p.state !== 'fuse') continue;
        if (Math.hypot(p.x - x, p.z - z) < reach) {
          if (land.boom(p.i)) stats.explodedPumps++;
        }
      }
    } catch (err) { console.warn('[worms] pumps', err); }
  }

  // car proxies lookup (for devouring cars cleanly when walk mode isn't hiding them)
  let carProxyCache = null;
  function carProxyOf(index) {
    if (!carProxyCache && scene) {
      carProxyCache = new Map();
      scene.traverse((o) => { const cc = o.userData && o.userData.car; if (cc && typeof cc.index === 'number') carProxyCache.set(cc.index, o); });
    }
    return carProxyCache ? carProxyCache.get(index) : null;
  }

  function hitCars(x, z, r, devourAllowed) {
    const c = C(), walk = WALK();
    const tc = (c && c.traffic && c.traffic()) || [];
    const cars = [...tc];
    if (walk && walk.parkedCars) try { cars.push(...walk.parkedCars()); } catch {}
    const reach = r + 0.28;

    for (const car of cars) {
      if (!car || car.scTaken || car.scWormHit) continue;
      if (Math.hypot(car.x - x, car.z - z) > reach) continue;
      car.scWormHit = true;

      const doExplode = !devourAllowed || Math.random() < CAR_EXPLODE_CHANCE;
      if (doExplode) {
        stats.explodedCars++;
        if (walk && walk.wreck && walk.igniteCar) {
          try {
            if (Math.random() < 0.72) walk.wreck(car);
            else walk.igniteCar(car);
            if (walk.startEffects) walk.startEffects();
          } catch (err) { console.warn('[worms] car explode', err); }
        } else {
          car.parked = Infinity; car.speed = 0;
          const idx = tc.indexOf(car), px = idx >= 0 ? carProxyOf(idx) : null;
          if (px) px.scale.set(1.1, 0.25, 1.15);
          window.dispatchEvent(new CustomEvent('sc:car-exploded', { detail: { x: car.x, z: car.z, cause: 'worm' } }));
        }
        // quick explosive flash/sparks
        if (c && c.bits) {
          for (let k = 0; k < 10; k++) {
            const a = Math.random() * Math.PI * 2, sp = rnd(0.8, 2.4);
            c.bits(car.x, 0.09, car.z, { vx: Math.cos(a) * sp, vy: rnd(0.8, 2.2), vz: Math.sin(a) * sp, size: rnd(0.015, 0.035), life: rnd(0.4, 0.85), color: '#ff9630', glow: true, g: 3.2, streak: 2 });
          }
        }
      } else {
        // devoured whole by the worm!
        stats.devouredCars++;
        car.scTaken = true; car.parked = Infinity; car.speed = 0;
        const idx = tc.indexOf(car), px = idx >= 0 ? carProxyOf(idx) : null;
        if (px) px.scale.set(0.0001, 0.0001, 0.0001);
        window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x: car.x, z: car.z, cause: 'worm', who: 'car' } }));
        if (c && c.bits) {
          for (let k = 0; k < 8; k++) {
            const a = Math.random() * Math.PI * 2, sp = rnd(0.4, 1.4);
            c.bits(car.x, 0.1, car.z, { vx: Math.cos(a) * sp, vy: rnd(0.6, 1.6), vz: Math.sin(a) * sp, size: rnd(0.014, 0.03), life: rnd(0.5, 1.0), color: '#8ad8eb', g: 3.8, bounce: 0.25 });
          }
        }
      }
    }

    // service vehicles (ambulances, fire engines, visitors)
    const srv = window.scServices;
    if (srv && srv.vehicles && srv.ignite) {
      try {
        const list = typeof srv.vehicles === 'function' ? srv.vehicles() : srv.vehicles;
        if (Array.isArray(list)) {
          for (const v of list) {
            if (!v || v.scWormHit) continue;
            if (Math.hypot(v.x - x, v.z - z) < reach) {
              v.scWormHit = true;
              srv.ignite(v.id);
              stats.explodedCars++;
            }
          }
        }
      } catch {}
    }
  }

  let screamLast = 0;
  function devourPeople(x, z, r, now) {
    const res = RES(), cops = COPS();
    const reach = r + 0.22;
    if (res && res.people && res.skin) {
      try {
        const people = res.people;
        for (let i = 0; i < people.length; i++) {
          const p = people[i];
          if (!p || p.state === 'inside' || p.state === 'down' || p.state === 'gone') continue;
          if (Math.hypot(p.x - x, p.z - z) > reach) continue;
          const info = res.skin(p, 'worm');
          if (info) {
            stats.devouredPeople++;
            if (res.spatter) res.spatter(info.x, (info.y ?? 0.04) + 0.08, info.z, rnd(-1, 1), rnd(-1, 1), 6, 0.8, 0.9);
            if (res.screamAt && now - screamLast > 350) { screamLast = now; res.screamAt(info.x, info.z, Math.random(), true); }
          }
        }
      } catch (err) { console.warn('[worms] residents', err); }
    }
    if (cops && cops.officers && cops.skin) {
      try {
        const list = cops.officers();
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          if (!o || (o.state !== 'exit' && o.state !== 'fight')) continue;
          if (Math.hypot(o.x - x, o.z - z) > reach) continue;
          if (cops.skin(i, 'worm')) stats.devouredPeople++;
        }
      } catch (err) { console.warn('[worms] cops', err); }
    }
  }

  function disturbGround(x, z, r, isBreach) {
    const walk = WALK(), c = C(), res = RES();
    hitPumps(x, z, r * 0.65);
    hitCars(x, z, r * 0.65, isBreach);
    devourPeople(x, z, r * 0.6, performance.now());
    if (walk && walk.propsNear && walk.knockProp) {
      try {
        for (const pr of walk.propsNear(x, z, r * 0.72)) {
          const dx = pr.x - x, dz = pr.z - z, l = Math.hypot(dx, dz) || 1;
          walk.knockProp(pr, { x: dx / l, y: 0, z: dz / l });
        }
      } catch {}
    }
    if (c && c.lampsOut) try { c.lampsOut(x, z, r * 0.85, { fell: (dd) => dd < r * 0.65 }); } catch {}
    if (res) {
      try {
        if (res.alarm) res.alarm(x, z, isBreach ? 5.5 : 3.2, 12);
        if (isBreach && res.avoid) res.avoid(x, z, r * 0.55, 50);
      } catch {}
    }
    if (isBreach) {
      window.dispatchEvent(new CustomEvent('sc:blast', { detail: { x, y: groundAt(x, z) + 0.08, z, gib: r * 0.25, knock: r * 0.55, panic: 5.5, source: 'worm' } }));
    }
  }

  function checkHurtPlayer(w, dt) {
    if (w.hurtCooldown > 0) { w.hurtCooldown -= dt; return; }
    const walk = WALK(), cops = COPS();
    if (!walk || !walk.walking || walk.god || !walk.player) return;
    const pl = walk.player;
    const dXZ = Math.hypot(pl.x - w.x, pl.z - w.z);
    if (dXZ < w.r + 0.2 && Math.abs(pl.y - w.y) < w.r + 0.35) {
      w.hurtCooldown = 1.0;
      shake(SHAKE * 1.4, pl);
      if (cops && cops.hurt) try { cops.hurt(1.5); } catch {}
    }
  }

  // ---------- rocket kill & bullet hits ----------
  // Blows out 3 rings around the impact, caps both torn ends with charred/bloody rims, and freezes the worm dead!
  function blowUpWorm(w, hitPos) {
    if (!w || w.gone) return false;
    // find closest visible segment to hitPos (if none passed, pick the highest visible segment)
    let bestSeg = -1, bestD = Infinity;
    if (hitPos) {
      for (let k = 0; k < SEGMENTS; k++) {
        const s = w.segs[k];
        if (!s || !s.visible || w.blown.has(k)) continue;
        const d = Math.hypot(s.x - hitPos.x, s.y - hitPos.y, s.z - hitPos.z);
        if (d < bestD) { bestD = d; bestSeg = k; }
      }
      // check head distance too
      const hd = Math.hypot(w.x - hitPos.x, w.y - hitPos.y, w.z - hitPos.z);
      if (hd < bestD) { bestD = hd; bestSeg = 1; }
    } else {
      let bestY = -Infinity;
      for (let k = 2; k < SEGMENTS - 3; k++) {
        const s = w.segs[k];
        if (s && s.visible && s.y > bestY) { bestY = s.y; bestSeg = k; }
      }
      if (bestSeg < 0) bestSeg = 5;
    }
    if (bestSeg < 0) return false;

    const wasAlive = !w.dead;
    w.dead = true;
    w.state = 'dead';
    w.mound.visible = false;
    if (wasAlive) stats.killedWorms++;

    // center a 4-segment hole so the open gap and both torn ends are clearly visible
    const center = clamp(bestSeg, 2, SEGMENTS - 5);
    const holeStart = center - 1, holeEnd = center + 2;
    for (let k = holeStart; k <= holeEnd; k++) {
      w.blown.add(k);
      w.rims.delete(k);
    }
    // place torn charred/bloody rim caps on the segments bordering the hole
    const assignRim = (segIdx, flip) => {
      if (segIdx < 0 || segIdx >= SEGMENTS || w.blown.has(segIdx)) return;
      if (!w.rims.has(segIdx)) {
        const slot = rimPoolCursor;
        rimPoolCursor = (rimPoolCursor + 1) % MAX_RIM_SLOTS;
        w.rims.set(segIdx, { slot, flip });
      }
    };
    assignRim(holeStart - 1, true);   // nearer head: open torn end faces backward (-Z) into the hole
    assignRim(holeEnd + 1, false);    // nearer tail: open torn end faces forward (+Z) into the hole

    const sp = w.segs[center] || { x: w.x, y: w.y, z: w.z };
    const bx = hitPos ? hitPos.x : sp.x, by = hitPos ? hitPos.y : sp.y, bz = hitPos ? hitPos.z : sp.z;
    w.lastHole = { x: sp.x, y: sp.y, z: sp.z };

    // big explosion + gore/ichor burst
    if (window.scRockets && window.scRockets.bang) {
      try { window.scRockets.bang(bx, by, bz, { x: 0, y: 1, z: 0 }, { scale: 1.45, source: 'worm-kill' }); } catch {}
    }
    goreBurst(bx, by, bz, w.r, true);
    shake(SHAKE * 1.35, { x: bx, z: bz });
    playSound('kill', { x: bx, z: bz });
    // immediately refresh instance matrices so the hole appears on the exact same frame
    syncWormMeshes(w);
    updateWaveState();
    return true;
  }

  function hookDamage() {
    if (damageRegistered) return;
    const c = C(); if (!c || !c.onDamage) return;
    damageRegistered = true;
    c.onDamage((ev) => {
      if (!ev || ev.kind !== 'blast' || ev.source !== 'rocket' || ev.x === undefined) return;
      const blastR = (ev.radius || 0.25) + 0.42;
      for (const w of worms) {
        if (w.gone) continue;
        // test against head and every visible aboveground segment
        let hit = false;
        const gyH = groundAt(w.x, w.z);
        if (w.y > gyH - w.r * 0.5 && Math.hypot(w.x - ev.x, w.y - ev.y, w.z - ev.z) < w.r + blastR) hit = true;
        if (!hit) {
          for (let k = 0; k < SEGMENTS; k++) {
            const s = w.segs[k];
            if (!s || !s.visible || w.blown.has(k)) continue;
            if (Math.hypot(s.x - ev.x, s.y - ev.y, s.z - ev.z) < s.r + blastR) { hit = true; break; }
          }
        }
        if (hit) blowUpWorm(w, { x: ev.x, y: ev.y ?? 0.2, z: ev.z });
      }
    });
  }

  // ray-sphere intersection (returns smallest positive t <= maxT, or -1)
  function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r, maxT) {
    const lx = ox - cx, ly = oy - cy, lz = oz - cz;
    const b = lx * dx + ly * dy + lz * dz;
    const c = lx * lx + ly * ly + lz * lz - r * r;
    const disc = b * b - c;
    if (disc < 0) return -1;
    const sq = Math.sqrt(disc);
    let t = -b - sq;
    if (t < 0) t = -b + sq;
    return (t >= 0 && t <= maxT) ? t : -1;
  }

  function hookWalk() {
    if (walkRegistered) return;
    const w = WALK(); if (!w || !w.addTarget) return;
    walkRegistered = true;
    w.addTarget({
      hit(o, d, maxT) {
        let best = null;
        for (const worm of worms) {
          if (worm.gone) continue;
          const gyH = groundAt(worm.x, worm.z);
          if (worm.y > gyH - worm.r * 0.4) {
            const t = raySphere(o.x, o.y, o.z, d.x, d.y, d.z, worm.x, worm.y, worm.z, worm.r * 1.15, best ? best.t : maxT);
            if (t >= 0) best = { t, worm, seg: 0 };
          }
          for (let k = 0; k < SEGMENTS; k++) {
            const s = worm.segs[k];
            if (!s || !s.visible || worm.blown.has(k)) continue;
            const t = raySphere(o.x, o.y, o.z, d.x, d.y, d.z, s.x, s.y, s.z, s.r * 1.05, best ? best.t : maxT);
            if (t >= 0) best = { t, worm, seg: k };
          }
        }
        if (best) best.at = { x: o.x + d.x * best.t, y: o.y + d.y * best.t, z: o.z + d.z * best.t };
        return best;
      },
      onHit(h, d, weapon) {
        if (!h || !h.worm) return;
        const at = h.at || { x: h.worm.x, y: h.worm.y, z: h.worm.z };
        if (weapon === 'rocket') blowUpWorm(h.worm, at);
        else goreBurst(at.x, at.y, at.z, h.worm.r * 0.5, false); // bullets chip & splash ichor without killing
      },
    });
    if (w.addRadar) {
      w.addRadar(() => worms.filter((m) => !m.dead && !m.gone).map((m) => ({ x: m.x, z: m.z, kind: 'enemy' })));
    }
  }

  // ---------- per-frame stepping ----------
  function appendTrail(w) {
    const tr = w.trail, last = tr[tr.length - 1];
    const d = Math.hypot(w.x - last.x, w.y - last.y, w.z - last.z);
    if (d >= 0.035) {
      tr.push({ x: w.x, y: w.y, z: w.z, h: w.heading });
      const maxPts = Math.ceil(((SEGMENTS + 6) * w.segStep) / 0.035) + 20;
      if (tr.length > maxPts) tr.splice(0, tr.length - maxPts);
    }
  }

  // sample point & tangent at distance `dist` behind the head along w.trail
  function sampleTrail(w, dist) {
    const tr = w.trail;
    let rem = dist, px = w.x, py = w.y, pz = w.z, ph = w.heading;
    for (let i = tr.length - 1; i >= 0; i--) {
      const q = tr[i];
      const seg = Math.hypot(px - q.x, py - q.y, pz - q.z);
      if (seg >= rem && seg > 1e-6) {
        const f = rem / seg;
        return {
          x: px + (q.x - px) * f,
          y: py + (q.y - py) * f,
          z: pz + (q.z - pz) * f,
          fx: (px - q.x) / seg,
          fy: (py - q.y) / seg,
          fz: (pz - q.z) / seg,
          h: q.h,
        };
      }
      rem -= seg;
      px = q.x; py = q.y; pz = q.z; ph = q.h;
    }
    return { x: px, y: py, z: pz, fx: Math.cos(ph), fy: 0, fz: Math.sin(ph), h: ph };
  }

  function syncWormMeshes(w) {
    const gyH = groundAt(w.x, w.z);
    const headVis = !w.gone && w.y > gyH - w.r * 0.95;
    w.head.root.visible = headVis;
    if (headVis) {
      const b = basisOf(w.fx, w.fy, w.fz, w.heading);
      writeMat(w.head.root.matrix.elements, 0, b, w.r, w.r, w.r, w.x, w.y, w.z);
      w.head.root.matrixWorldNeedsUpdate = true;
      const jawAng = 0.06 + w.jawOpen * 0.72;
      for (const j of w.head.jaws) j.rotation.y = jawAng;
      for (const tg of w.head.tongues) {
        const sc = 0.35 + w.jawOpen * 0.85;
        tg.m.scale.set(sc, sc, sc);
        if (!w.dead) {
          tg.m.rotation.x = Math.sin(w.age * 9 + tg.phase) * 0.25 * w.jawOpen;
          tg.m.rotation.y = Math.cos(w.age * 7.5 + tg.phase) * 0.25 * w.jawOpen;
        }
      }
    }

    const sm = segMesh.instanceMatrix.array;
    const rm = rimMesh.instanceMatrix.array;
    for (let k = 0; k < SEGMENTS; k++) {
      const slot = (w.segBase + k) % MAX_SEG_SLOTS;
      const off = slot * 16;
      const rim = w.rims.get(k);
      if (w.gone || w.blown.has(k)) {
        sm.fill(0, off, off + 16);
        w.segs[k] = { x: w.x, y: -10, z: w.z, r: 0, visible: false };
        continue;
      }
      const p = sampleTrail(w, (k + 0.9) * w.segStep);
      // gentle organic taper toward the tail
      const tailF = k > SEGMENTS * 0.65 ? lerp(1, 0.32, (k - SEGMENTS * 0.65) / (SEGMENTS * 0.35)) : 1;
      // subtle peristaltic pulse along the body while alive
      const pulse = w.dead ? 1 : 1 + 0.055 * Math.sin(k * 0.65 - w.age * 8.5);
      const rad = w.r * tailF * pulse;
      const gy = groundAt(p.x, p.z);
      const vis = p.y > gy - rad * 0.92;
      w.segs[k] = { x: p.x, y: p.y, z: p.z, r: rad, visible: vis };

      if (!vis) {
        sm.fill(0, off, off + 16);
        if (rim) rm.fill(0, rim.slot * 16, rim.slot * 16 + 16);
        continue;
      }
      if (rim) {
        // hide normal ring, render torn charred/bloody cavity rim pointing into the hole
        sm.fill(0, off, off + 16);
        const sign = rim.flip ? -1 : 1;
        const b = basisOf(p.fx * sign, p.fy * sign, p.fz * sign, p.h);
        writeMat(rm, rim.slot * 16, b, rad, rad, w.segStep * 0.85, p.x, p.y, p.z);
        rimMesh.count = Math.max(rimMesh.count, rim.slot + 1);
      } else {
        const b = basisOf(p.fx, p.fy, p.fz, p.h);
        writeMat(sm, off, b, rad, rad, w.segStep * 0.88, p.x, p.y, p.z);
      }
    }
    segMesh.count = Math.min(MAX_SEG_SLOTS, Math.max(segMesh.count, w.segBase + SEGMENTS));
    segMesh.instanceMatrix.needsUpdate = true;
    if (rimMesh.count) rimMesh.instanceMatrix.needsUpdate = true;
  }

  function stepWorm(w, dt, now) {
    if (w.dead || w.gone) return;
    w.age += dt;
    if (w.state === 'burrow' || w.state === 'breach') w.roamT += dt;

    if (w.state === 'approach' || w.state === 'burrow' || w.state === 'leave') {
      // underground steering & movement
      let desiredH = w.heading;
      if (w.state === 'leave') {
        desiredH = w.leaveHeading;
      } else if (w.target) {
        desiredH = Math.atan2(w.target.z - w.z, w.target.x - w.x);
      }
      // organic serpentine weave while burrowing
      const weave = Math.sin(w.age * 3.1 + w.weavePhase) * 0.24;
      let diff = desiredH + weave - w.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      w.heading += clamp(diff, -2.6 * dt, 2.6 * dt);

      const sp = w.speedUnder, ds = sp * dt;
      w.fx = Math.cos(w.heading); w.fy = 0; w.fz = Math.sin(w.heading);
      w.x += w.fx * ds; w.z += w.fz * ds;
      const gy = groundAt(w.x, w.z);
      w.y = gy - w.r * 1.35;
      w.jawOpen = lerp(w.jawOpen, 0.05, Math.min(1, dt * 6));

      // active pushed-up earth mound churning right above the head
      w.mound.visible = true;
      const heave = 0.88 + 0.18 * Math.sin(w.age * 16 + w.weavePhase);
      w.mound.position.set(w.x, gy + 0.005, w.z);
      w.mound.rotation.set(Math.sin(w.age * 12) * 0.06, -w.heading + Math.PI * 0.5, Math.cos(w.age * 14) * 0.06);
      w.mound.scale.set(w.r * 1.65 * heave, w.r * 1.35 * heave, w.r * 1.85);

      // leave persistent churned-earth furrow trail & throw up quick soil particles
      w.furrowAcc += ds;
      if (w.furrowAcc >= 0.22) {
        w.furrowAcc = 0;
        stampFurrow(w.x - w.fx * w.r * 0.5, w.z - w.fz * w.r * 0.5, w.heading, w.r);
      }
      w.sprayAcc += ds;
      if (w.sprayAcc >= 0.16) {
        w.sprayAcc = 0;
        burrowSpray(w.x, gy, w.z, w.heading, w.r);
      }

      // underground disturbance in the city (petrol stations, cars, people, props)
      if (insideBox(w.x, w.z, w.box, 1.5)) {
        hitPumps(w.x, w.z, w.r * 0.9);
        hitCars(w.x, w.z, w.r * 0.72, false);
        devourPeople(w.x, w.z, w.r * 0.65, now);
        w.alarmAcc += dt;
        if (w.alarmAcc >= 0.9) {
          w.alarmAcc = 0;
          const res = RES();
          if (res && res.alarm) try { res.alarm(w.x, w.z, 3.4, 8); } catch {}
        }
      }

      // transitions
      if (w.state === 'approach') {
        if (insideBox(w.x, w.z, w.box, 0.4) || Math.hypot(w.target.x - w.x, w.target.z - w.z) < 0.8) {
          w.target = pickTarget(w, w.box, w.opts);
          startBreach(w);
        }
      } else if (w.state === 'burrow') {
        w.burrowLeft -= ds;
        if (w.roamT >= w.roamLimit) {
          startLeave(w);
        } else if (w.burrowLeft <= 0 || Math.hypot(w.target.x - w.x, w.target.z - w.z) < 1.6) {
          startBreach(w);
        }
      } else if (w.state === 'leave') {
        const tailEnd = sampleTrail(w, SEGMENTS * w.segStep);
        if (!insideBox(w.x, w.z, w.box, LEAVE_DIST) && !insideBox(tailEnd.x, tailEnd.z, w.box, 2.5)) {
          w.gone = true;
          w.mound.visible = false;
          w.head.root.visible = false;
        }
      }
    } else if (w.state === 'breach') {
      const arc = w.arc;
      w.mound.visible = false;
      const ds = w.speedAir * dt;
      arc.s += ds;
      const u = clamp(arc.s / arc.len, 0, 1);
      const x = lerp(arc.x0, arc.x1, u);
      const z = lerp(arc.z0, arc.z1, u);
      const baseG = lerp(arc.y0, arc.y1, u);
      // smooth arch: rises steeply from below ground, peaks at H, plunges back below ground
      const yOff = -w.r * 0.95 + Math.sin(u * Math.PI) * (arc.H + w.r * 0.95);
      const y = baseG + yOff;

      const tx = arc.x1 - arc.x0, tz = arc.z1 - arc.z0;
      const ty = (arc.y1 - arc.y0) + Math.cos(u * Math.PI) * Math.PI * (arc.H + w.r * 0.95);
      const tl = Math.hypot(tx, ty, tz) || 1;
      w.x = x; w.y = y; w.z = z;
      w.fx = tx / tl; w.fy = ty / tl; w.fz = tz / tl;
      w.heading = arc.heading;

      // jaws flare wide open on ascent & apex, clamp down as it dives
      const wantJaw = u < 0.72 ? Math.sin(clamp(u / 0.72, 0, 1) * Math.PI * 0.85) * (0.85 + 0.15 * Math.sin(w.age * 14)) : (1 - u) / 0.28 * 0.45;
      w.jawOpen = lerp(w.jawOpen, clamp(wantJaw, 0, 1), Math.min(1, dt * 12));

      // active collisions during the breach!
      chewBuildings(w, now);
      if (y < groundAt(x, z) + 0.75) {
        hitPumps(x, z, w.r);
        hitCars(x, z, w.r, true);
        devourPeople(x, z, w.r, now);
      }
      checkHurtPlayer(w, dt);

      // occasional airborne dust/dirt shedding off the worm's hide
      w.sprayAcc += ds;
      if (w.sprayAcc >= 0.28 && C() && C().bits) {
        w.sprayAcc = 0;
        C().bits(x + rnd(-w.r, w.r), y - w.r * 0.4, z + rnd(-w.r, w.r), {
          vx: rnd(-0.4, 0.4), vy: rnd(-0.2, 0.3), vz: rnd(-0.4, 0.4),
          size: rnd(0.018, 0.042), life: rnd(0.55, 1.0), color: DIRT_COLS[(Math.random() * DIRT_COLS.length) | 0], g: 3.8, bounce: 0.15,
        });
      }

      if (u >= 1) {
        // plunge back underground!
        const gy = groundAt(arc.x1, arc.z1);
        stampBreach(arc.x1, arc.z1, w.r);
        burstDirt(arc.x1, gy, arc.z1, w.r, 1.25);
        disturbGround(arc.x1, arc.z1, w.r * 2.1, true);
        shake(SHAKE * 0.75, { x: arc.x1, z: arc.z1 });
        playSound('dive', { x: arc.x1, z: arc.z1 });
        if (w.roamT >= w.roamLimit) startLeave(w);
        else startBurrow(w);
      }
    }

    appendTrail(w);
    syncWormMeshes(w);
  }

  // ---------- camera shake ----------
  let shakeAmp = 0;
  function shake(a, p) {
    const walk = WALK();
    if (walk && walk.walking && p && walk.player) {
      const pl = walk.player;
      a *= clamp(1.35 - Math.hypot(pl.x - p.x, pl.z - p.z) / 8, 0, 1.2);
    }
    shakeAmp = Math.max(shakeAmp, a);
  }
  function stepShake(dt) {
    const el = C() && C().renderer && C().renderer.domElement; if (!el) return;
    shakeAmp *= Math.exp(-5.5 * dt);
    if (shakeAmp < 0.3) {
      if (el.style.transform && el.dataset.scWormShake) { el.style.transform = ''; delete el.dataset.scWormShake; }
      return;
    }
    el.dataset.scWormShake = '1';
    el.style.transform = `translate(${((Math.random() * 2 - 1) * shakeAmp).toFixed(1)}px, ${((Math.random() * 2 - 1) * shakeAmp).toFixed(1)}px)`;
  }

  // ---------- sound ----------
  let audio = null, noiseBuf = null, rumble = null;
  function audioCtx() {
    audio = audio || (C() && C().audio ? C().audio() : new AudioContext());
    if (!noiseBuf) {
      noiseBuf = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
      const ch = noiseBuf.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    }
    return audio;
  }
  function nearVol(p) {
    const walk = WALK();
    if (!p || !walk || !walk.walking || !walk.player) return 1;
    const pl = walk.player;
    return Math.max(0.14, 1 / (1 + Math.hypot(pl.x - p.x, pl.z - p.z) / 4.5));
  }
  function startRumble() {
    if (!SOUND || rumble) return;
    try {
      const a = audioCtx(), t = a.currentTime;
      const src = a.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const flt = a.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = 95;
      const osc = a.createOscillator(); osc.type = 'sine'; osc.frequency.value = 38;
      const og = a.createGain(); og.gain.value = 0.35;
      const g = a.createGain(); g.gain.setValueAtTime(0.0001, t);
      src.connect(flt); flt.connect(g);
      osc.connect(og); og.connect(g);
      g.connect(audioOut(a));
      src.start(t); osc.start(t);
      rumble = { a, src, osc, g };
    } catch {}
  }
  function updateRumble() {
    if (!rumble) return;
    const liveUnder = worms.filter((w) => !w.dead && !w.gone && (w.state === 'approach' || w.state === 'burrow' || w.state === 'leave'));
    if (!liveUnder.length) {
      const aliveAny = worms.some((w) => !w.dead && !w.gone);
      if (!aliveAny) {
        try {
          const t = rumble.a.currentTime;
          rumble.g.gain.setTargetAtTime(0.0001, t, 0.15);
          rumble.src.stop(t + 0.5); rumble.osc.stop(t + 0.5);
        } catch {}
        rumble = null;
        return;
      }
      try { rumble.g.gain.setTargetAtTime(0.04, rumble.a.currentTime, 0.15); } catch {}
      return;
    }
    let bestV = 0;
    for (const w of liveUnder) bestV = Math.max(bestV, nearVol(w));
    const target = Math.min(0.42, (0.16 + liveUnder.length * 0.08) * bestV);
    try { rumble.g.gain.setTargetAtTime(target, rumble.a.currentTime, 0.12); } catch {}
  }
  function playSound(kind, p) {
    if (!SOUND) return;
    try {
      const a = audioCtx(), t = a.currentTime, v = nearVol(p);
      const mkNoise = (dur) => { const s = a.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.start(t, Math.random()); s.stop(t + dur); return s; };
      if (kind === 'breach') {
        // explosive dirt burst + guttural Dune/Tremors roar
        const s = mkNoise(1.4), f = a.createBiquadFilter(), g = a.createGain();
        f.type = 'bandpass'; f.Q.value = 0.8; f.frequency.setValueAtTime(520, t); f.frequency.exponentialRampToValueAtTime(95, t + 1.3);
        g.gain.setValueAtTime(0.62 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
        s.connect(f); f.connect(g); g.connect(audioOut(a));
        const osc = a.createOscillator(), of = a.createBiquadFilter(), og = a.createGain();
        osc.type = 'sawtooth'; osc.frequency.setValueAtTime(118, t); osc.frequency.exponentialRampToValueAtTime(42, t + 1.15);
        of.type = 'lowpass'; of.frequency.setValueAtTime(340, t); of.frequency.exponentialRampToValueAtTime(110, t + 1.15);
        og.gain.setValueAtTime(0.001, t); og.gain.linearRampToValueAtTime(0.32 * v, t + 0.1); og.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
        osc.connect(of); of.connect(og); og.connect(audioOut(a)); osc.start(t); osc.stop(t + 1.25);
      } else if (kind === 'dive') {
        const s = mkNoise(1.0), f = a.createBiquadFilter(), g = a.createGain();
        f.type = 'lowpass'; f.frequency.setValueAtTime(360, t); f.frequency.exponentialRampToValueAtTime(65, t + 0.95);
        g.gain.setValueAtTime(0.55 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.98);
        s.connect(f); f.connect(g); g.connect(audioOut(a));
      } else if (kind === 'crunch') {
        const s = mkNoise(0.65), f = a.createBiquadFilter(), g = a.createGain();
        f.type = 'bandpass'; f.Q.value = 1.1; f.frequency.setValueAtTime(860, t); f.frequency.exponentialRampToValueAtTime(180, t + 0.6);
        g.gain.setValueAtTime(0.45 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.62);
        s.connect(f); f.connect(g); g.connect(audioOut(a));
      } else if (kind === 'kill') {
        // loud blast + dying shriek
        const s = mkNoise(1.8), f = a.createBiquadFilter(), g = a.createGain();
        f.type = 'lowpass'; f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(70, t + 1.7);
        g.gain.setValueAtTime(0.85 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.75);
        s.connect(f); f.connect(g); g.connect(audioOut(a));
        const osc = a.createOscillator(), og = a.createGain();
        osc.type = 'sawtooth'; osc.frequency.setValueAtTime(290, t); osc.frequency.exponentialRampToValueAtTime(48, t + 1.2);
        og.gain.setValueAtTime(0.35 * v, t); og.gain.exponentialRampToValueAtTime(0.001, t + 1.25);
        osc.connect(og); og.connect(audioOut(a)); osc.start(t); osc.stop(t + 1.3);
      }
    } catch {}
  }

  // ---------- main loop & wave control ----------
  function updateWaveState() {
    const alive = worms.some((w) => !w.dead && !w.gone);
    if (waveActive && !alive) {
      waveActive = false;
      updateButton();
    }
  }

  function step(dt) {
    if (!ready) return;
    if (!walkRegistered) hookWalk();
    if (!damageRegistered) hookDamage();
    dt = Math.min(dt, 0.05);
    const now = performance.now();
    for (let i = 0; i < worms.length; i++) {
      try { stepWorm(worms[i], dt, now); } catch (err) { console.warn('[worms] step', err); }
    }
    updateWaveState();
    updateRumble();
    stepShake(dt);
  }

  function start(opts = {}) {
    if (!C()) { alert('De reuzenwormen hebben het core-script nodig (savings-city-core).'); return null; }
    if (!ensure()) { alert('De 3D-stad is nog niet geladen.'); return null; }
    if (waveActive) return null;
    hookWalk();
    hookDamage();
    carProxyCache = null;
    const box = cityBox();
    const count = opts.count || WORMS;
    waveActive = true;
    const spawned = [];
    for (let i = 0; i < count; i++) spawned.push(spawnWorm(i, count, box, opts));
    startRumble();
    updateButton();
    return { count: spawned.length, box };
  }

  function stop() {
    for (const w of worms) if (!w.dead && !w.gone) startLeave(w);
    updateButton();
  }

  // ---------- menu entry ----------
  const SVG = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="g-ico" aria-hidden="true"';
  const ICON = `<svg ${SVG}><path d="M4 19c0-4 3-7 6-7s4 3 4 7"/><path d="M7 12c0-4 3-7 6-7 3.5 0 6 3 6 7 0 2.5-1 5-1 7"/><circle cx="15.5" cy="9.5" r="1"/><path d="M2 19h20"/></svg>`;
  function updateButton() { const c = window.scCore; if (c && c.menu) c.menu.update(); }
  whenCore((c) => c.menu && c.menu.add({
    id: 'worms', order: 28, icon: ICON,
    label: () => (waveActive ? 'Reuzenwormen wegjagen' : 'Reuzenwormen'),
    active: () => waveActive,
    onClick: () => { try { audioCtx(); } catch {} if (waveActive) stop(); else start(); },
  }));

  // shader warm-up at load so the first breach doesn't stutter
  whenCore((c) => c.warm && c.warm(() => (ensure() ? [
    new K.Mesh(ringGeo, bodyMat),
    new K.Mesh(rimGeo, bodyMat),
    new K.Mesh(headGeo, bodyMat),
    new K.Mesh(jawGeo, bodyMat),
    new K.Mesh(breachGeo, dirtMat),
    new K.Mesh(moundGeo, dirtMat),
  ] : null)));

  // ---------- test hooks ----------
  window.scWorms = {
    start: (opts) => start(opts || {}),
    stop,
    kill: (i = 0, at = null) => (worms[i] ? blowUpWorm(worms[i], at) : false),
    get active() { return waveActive; },
    get worms() {
      return worms.map((w) => ({
        id: w.id, state: w.state, dead: w.dead, gone: w.gone,
        x: w.x, y: w.y, z: w.z, r: w.r, roamT: w.roamT, breaches: w.breaches,
        blown: [...w.blown], holeAt: w.lastHole || null,
        visibleSegs: w.segs.filter((s) => s && s.visible).length,
      }));
    },
    get stats() { return { ...stats }; },
  };
})();
