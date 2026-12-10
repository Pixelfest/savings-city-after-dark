// ==UserScript==
// @name         Savings City – mountains
// @namespace    savings-city-tweaks
// @version      1.0
// @description  Surrounds the city with low-poly mountain ranges, so the world no longer ends in an endless green plane. Green foothills, grey rock and snowy peaks (more snow in winter), hazy in the distance. They follow the city when it grows, and walk mode (and cars, police, …) can't go through them. Needs the core script.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * One mesh: a height field on a grid of CELL tiles around the city, nudged at random so it looks
 * hand-made, one flat colour per triangle (low-poly). Height grows with the distance outside the
 * city's bounds (projects, roads, water, the welcome sign): flat for MARGIN tiles, then rising over
 * RISE tiles to ranges of up to HEIGHT, down again at the far side. The slope from the city edge stays below SLOPE, so the app's
 * isometric view (35° down) always sees over them into the city.
 * Fog: the scene's fog, but as if the mountains were FOG_SCALE times as far (walk mode's fog would
 * hide them otherwise). Colours: the foot takes the app's ground colour; in winter (the app's
 * snowfall is in the scene) the snow line comes down and the forests are white.
 * scMountains = { heightAt(x, z), bounds, mesh, rebuild() }.
 */
(function () {
  'use strict';

  // ---- settings (tiles; 1 tile ≈ 20 m) --------------------------------------------------------
  const MARGIN = 14;            // flat land between the city's edge and the foot of the mountains
  const RISE = 26;              // over this distance they rise to full height
  const DEPTH = 80;             // how far beyond the city's edge the mountains reach
  const HEIGHT = 16;            // highest peaks (≈ 320 m)
  const SLOPE = 0.5;            // never higher than this × the distance to the city's edge (iso view: < 0.7)
  const CELL = 2.2;             // size of a triangle pair (low-poly)
  const JITTER = 0.35;          // random shift of the grid points (× CELL)
  const SNOW = 0.62, SNOW_WINTER = 0.3;   // snow line (× HEIGHT)
  const FOG_SCALE = 0.4;        // the mountains get fog as if they were this × as far
  const SEED = 7;
  const CHECK_MS = 2000;        // how often the city bounds and the ground colour are checked
  const COLORS = {
    forest: ['#557a45', '#4b6d3d', '#5f8450'], rock: ['#8a8174', '#7b7368', '#968d80'],
    scree: ['#a39a8a'], snow: ['#f3f5f7', '#e8ecf0'], snowyGround: '#dde1e7',
  };
  // ----------------------------------------------------------------------------------------------

  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  const enabled = () => { const S = window.scCore && window.scCore.settings; return !S || S.get('mountains') !== false; };

  // ---- noise ----
  function hash(ix, iz) {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(SEED, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function ridged(x, z) {
    let s = 0, amp = 0.55, f = 1, w = 0;
    for (let o = 0; o < 4; o++) { s += amp * (1 - Math.abs(2 * vnoise(x * f + o * 17.3, z * f - o * 9.1) - 1)); w += amp; amp *= 0.5; f *= 2.1; }
    return s / w;
  }
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // ---- the city's bounds ----
  let bounds = null;
  function cityBounds(v) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const add = (x, z) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; };
    for (const p of v.placed || []) if (Number.isFinite(p.gx)) { add(p.gx, p.gy); add(p.gx + 4, p.gy + 4); }
    for (const k of v.roads || []) { const [x, y] = String(k).split(',').map(Number); if (Number.isFinite(x)) { add(x - 1, y - 1); add(x + 2, y + 2); } }
    for (const k of v.water || []) { const [x, y] = String(k).split(',').map(Number); if (Number.isFinite(x)) { add(x, y); add(x + 1, y + 1); } }
    if (!Number.isFinite(x0)) return null;
    add(-7, -6); add(-2, -3);                                    // the welcome sign and billboard
    return { x0: Math.floor(x0), z0: Math.floor(z0), x1: Math.ceil(x1), z1: Math.ceil(z1) };
  }
  const outside = (b, x, z) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.z0 - z, 0, z - b.z1));

  function height(b, x, z) {
    const d = outside(b, x, z);
    if (d <= MARGIN || d >= MARGIN + DEPTH) return 0;
    const t = smooth(MARGIN, MARGIN + RISE, d) * smooth(MARGIN + DEPTH, MARGIN + DEPTH - 14, d);
    const r = ridged(x / 23, z / 23), n = vnoise(x / 9 + 40, z / 9 - 40);
    const h = HEIGHT * t * (0.25 + 0.75 * r * r) * (0.75 + 0.25 * n) + 1.2 * smooth(MARGIN, MARGIN + 6, d) * n;
    return Math.min(h, SLOPE * (d - MARGIN * 0.6));
  }
  const heightAt = (x, z) => (bounds && mesh && mesh.visible ? Math.max(0, height(bounds, x, z) - 0.05) : 0);

  // ---- the mesh ----
  let K = null, mesh = null, mat = null, tris = null, groundMat = null, colorKey = '';
  function material() {
    if (mat) return mat;
    mat = new K.Lambert({ vertexColors: true });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.scFogScale = { value: FOG_SCALE };
      sh.fragmentShader = 'uniform float scFogScale;\n' + sh.fragmentShader.replace('#include <fog_fragment>', `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float scFd = vFogDepth * scFogScale;
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * scFd * scFd );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth * scFogScale );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`);
    };
    mat.customProgramCacheKey = () => 'sc-mountains';
    return mat;
  }

  function build(c, b) {
    const x0 = b.x0 - MARGIN - DEPTH, z0 = b.z0 - MARGIN - DEPTH;
    const nx = Math.ceil((b.x1 - b.x0 + 2 * (MARGIN + DEPTH)) / CELL), nz = Math.ceil((b.z1 - b.z0 + 2 * (MARGIN + DEPTH)) / CELL);
    const W = nx + 1, PX = new Float32Array(W * (nz + 1)), PY = new Float32Array(W * (nz + 1)), PZ = new Float32Array(W * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const k = j * W + i, edge = i === 0 || j === 0 || i === nx || j === nz;
      const x = x0 + i * CELL + (edge ? 0 : (hash(i, j + 9999) - 0.5) * 2 * JITTER * CELL);
      const z = z0 + j * CELL + (edge ? 0 : (hash(i + 9999, j) - 0.5) * 2 * JITTER * CELL);
      PX[k] = x; PZ[k] = z; PY[k] = height(b, x, z);
    }
    const P = [], N = [], T = [];
    const tri = (a, bb, cc) => {
      if (PY[a] <= 0 && PY[bb] <= 0 && PY[cc] <= 0) return;
      const ax = PX[a], ay = PY[a] - 0.05, az = PZ[a], bx = PX[bb], by = PY[bb] - 0.05, bz = PZ[bb], cx = PX[cc], cy = PY[cc] - 0.05, cz = PZ[cc];
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
      let n0 = uy * vz - uz * vy, n1 = uz * vx - ux * vz, n2 = ux * vy - uy * vx;
      const l = Math.hypot(n0, n1, n2) || 1; n0 /= l; n1 /= l; n2 /= l;
      if (n1 < 0) { n0 = -n0; n1 = -n1; n2 = -n2; P.push(ax, ay, az, cx, cy, cz, bx, by, bz); }
      else P.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      for (let q = 0; q < 3; q++) N.push(n0, n1, n2);
      T.push((ay + by + cy) / 3 + 0.05, n1, hash(a, cc));
    };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * W + i, bq = a + 1, cq = a + W, dq = a + W + 1;
      if ((i + j) & 1) { tri(a, cq, bq); tri(bq, cq, dq); } else { tri(a, cq, dq); tri(a, dq, bq); }
    }
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    g.setAttribute('color', new K.Attr(new Float32Array(P.length), 3));
    g.computeBoundingSphere();
    tris = T; colorKey = '';
    if (!mesh) {
      mesh = new K.Mesh(g, material());
      mesh.name = 'sc-mountains';
      mesh.userData.scMountains = true;
      mesh.raycast = () => {};                                    // never in the way of the app's (or anyone's) picking
      mesh.matrixAutoUpdate = false;
    } else { const old = mesh.geometry; mesh.geometry = g; old.dispose(); }
    if (mesh.parent !== c.scene) c.scene.add(mesh);
    paint();
  }

  // the app's ground: the biggest flat plane at y = 0
  function ground(c) {
    if (groundMat && groundMat.color) return groundMat;
    c.scene.traverse((o) => {
      const g = o.geometry;
      if (groundMat || !o.isMesh || !g || g.type !== 'PlaneGeometry' || Math.abs(o.position.y) > 0.01) return;
      if (g.parameters && g.parameters.width >= 500 && o.material && o.material.color) groundMat = o.material;
    });
    return groundMat;
  }

  // winter: the app's snowfall layer is in the scene (its shader has uCenter, uBox, uSize)
  let snowFound = false;
  function snowing(c) {
    if (!snowFound && c.scene) c.scene.traverse((o) => { const u = o.material && o.material.uniforms; if (u && u.uCenter && u.uBox && u.uSize) snowFound = true; });
    return snowFound;
  }

  const lin = new Map();
  const rgb = (hex) => { let v = lin.get(hex); if (!v) { const k = new K.Color(hex); v = [k.r, k.g, k.b]; lin.set(hex, v); } return v; };
  function paint() {
    if (!mesh || !tris) return;
    const gm = ground(window.scCore), gc = gm ? [gm.color.r, gm.color.g, gm.color.b] : rgb('#c4e2a6');
    const winter = snowing(window.scCore);
    const key = gc.map((v) => v.toFixed(3)).join(',') + winter;
    if (key === colorKey) return;
    colorKey = key;
    const snow = (winter ? SNOW_WINTER : SNOW) * HEIGHT, col = mesh.geometry.attributes.color, A = col.array;
    const pick = (list, r) => rgb(list[Math.floor(r * list.length) % list.length]);
    for (let t = 0, n = tris.length / 3; t < n; t++) {
      const h = tris[t * 3], ny = tris[t * 3 + 1], r = tris[t * 3 + 2];
      let c;
      if (h > snow + (r - 0.5) * 2 && ny > 0.55) c = pick(COLORS.snow, r);
      else if (ny < 0.72 || h > snow * 0.8) c = pick(COLORS.rock, r);
      else if (h > snow * 0.6) c = pick(COLORS.scree.concat(COLORS.rock), r);
      else if (h < 1.2) { const f = pick(COLORS.forest, r), s = h / 1.2; c = winter ? rgb(COLORS.snowyGround) : [gc[0] + (f[0] - gc[0]) * s, gc[1] + (f[1] - gc[1]) * s, gc[2] + (f[2] - gc[2]) * s]; }
      else c = winter && r < 0.5 ? rgb(COLORS.snow[1]) : pick(COLORS.forest, r);
      const k = 0.94 + 0.12 * hash(t, 77);
      for (let q = 0; q < 3; q++) { A[t * 9 + q * 3] = c[0] * k; A[t * 9 + q * 3 + 1] = c[1] * k; A[t * 9 + q * 3 + 2] = c[2] * k; }
    }
    col.needsUpdate = true;
  }

  let lastKey = '';
  function check(c) {
    if (!c.scene || !(K = K || c.classes())) return;
    const on = enabled();
    if (mesh) mesh.visible = on;
    if (!on) return;
    const v = c.view && c.view();
    const b = v && cityBounds(v);
    if (b) {
      const key = `${b.x0},${b.z0},${b.x1},${b.z1}`;
      if (key !== lastKey || !mesh || mesh.parent !== c.scene) { lastKey = key; bounds = b; build(c, b); }
    }
    paint();
  }

  whenCore((c) => {
    if (c.settings) c.settings.define({ id: 'mountains', label: 'Bergen rond de stad', type: 'toggle', value: true, tab: 'Graphics', group: 'Natuur en weer',
      help: 'Lage, hoekige bergketens rondom de stad in plaats van een eindeloze vlakte.' });
    if (c.settings) c.settings.onChange('mountains', () => check(c));
    setInterval(() => { try { check(c); } catch (e) { console.warn('[mountains]', e); } }, CHECK_MS);
  });

  window.scMountains = {
    heightAt,
    get bounds() { return bounds; },
    get mesh() { return mesh; },
    rebuild() { lastKey = ''; if (window.scCore) check(window.scCore); },
  };
})();
