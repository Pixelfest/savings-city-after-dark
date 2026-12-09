// ==UserScript==
// @name         Savings City – auto layout (main street, tall in the centre)
// @namespace    savings-city-tweaks
// @version      3.1
// @description  Shows the city rearranged like a real town: a main boulevard from the welcome sign with the tallest buildings along it and a city park in the middle of it, city blocks around it, smaller buildings outward, every street part of a loop (no dead ends), no water. View only – nothing is saved to the server.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * How it works
 * ------------
 * The app loads the whole city with one request, GET /api/city → {projects, roads, revision}.
 *   project.gx / gy / facing   – grid position + which side the front door is on (0=N 1=E 2=S 3=W)
 *   roads                      – keys "x,y,h" / "x,y,v": road on the grid line from point (x,y)
 *                                to (x+1,y) (h) or (x,y+1) (v). A front door must touch a road.
 *   water                      – tiles "x,y" of lakes and canals (left out: the layout has no water)
 * This script intercepts that response and replaces positions and roads with a generated layout,
 * and removes all water (also from the /api/city/changes updates the app polls for).
 * Building shapes and heights come from the app's own code (found by the core script, savings-city-core),
 * so the layout uses exactly the footprints the app will draw.
 *
 * Algorithm ("planned town": street plan first, then lots)
 *   1. Street plan. A main boulevard runs through the middle of the plan: two parallel roads one
 *      tile apart (the app drives these as a divided road, one way each). Cross streets every
 *      BLOCK_W tiles and parallel streets at BLOCK_D tiles cut the land into city blocks; blocks
 *      near the boulevard are deep (room for big buildings back to back), outer blocks shallower.
 *      The rows along the boulevard share its crossings; further out each row is shifted a little
 *      (SHIFT), giving T-junctions instead of one rigid grid.
 *   2. Lots. Only the k blocks nearest the centre may be used, k as small as possible (binary
 *      search), so the outer blocks fill up instead of getting a house here and there. Buildings
 *      are placed one at a time, tallest first. Every building stands inside one block, flush
 *      against one of the block's sides with its front door on that street, and keeps GAP tiles
 *      from its neighbours in the block (two buildings of DENSE_FLOORS or more may stand wall to
 *      wall, like a real downtown). Of all such spots (every allowed block, every rotation)
 *      the one with the lowest score wins: distance from the centre, measured so the city stretches
 *      along the boulevard (STRETCH), minus a bonus for facing the boulevard (MAIN_BONUS) and for
 *      closing up to a neighbour or a block corner (SNUG, so frontages fill up without slivers).
 *      So the tallest buildings line the boulevard downtown, smaller ones fill the blocks outward,
 *      and small buildings later fill the gaps the big ones left.
 *   3. Consolidation. Thinly used blocks are emptied when their buildings fit in the gaps of the
 *      other used blocks (and the rest of the city stays in one piece), so the edge stays compact.
 *   4. Roads = the four sides of every block that has a building (plus the boulevard). Every road
 *      is part of a block's loop, so there are no dead ends and everything is connected.
 *   City park: a city of PARK_FROM buildings or more gets a park as big as PARK_SCALE of its biggest
 *      buildings – a lot with no door, placed before every building (so it gets the middle of the
 *      boulevard) and kept out of the consolidation – and one empty block beside the city keeps its
 *      roads, for the public buildings that would have stood there. scAutoLayout.park says where it
 *      is; the landmarks script lays it out.
 *   5. The whole plan is moved next to the welcome sign, on the side where the city stood before,
 *      with the boulevard pointing at the sign; the boulevard runs up to it (ENTRANCE).
 *
 * While the layout is on, requests that would save positions or roads are blocked, so the
 * real (server) city is never changed. Turn the layout off to place buildings or roads.
 */
(function () {
  'use strict';

  // ---- settings -------------------------------------------------------------------------
  const GAP = 1;              // empty tiles between buildings in the same block …
  const DENSE_FLOORS = 10;    // … except between two buildings this tall or taller: downtown stands wall to wall
  const BLOCK_W = [8, 7, 9, 8, 7, 9];   // block lengths along the boulevard (tiles), repeated
  const BLOCK_D = [7, 6, 5, 5, 4, 4, 4, 4, 4, 4, 4, 4]; // block depths, from the boulevard outward
  const SHIFT = 3;            // the outer rows of blocks are shifted up to this many tiles along the boulevard
  const STRETCH = 0.75;       // < 1: the city is longer along the boulevard than across it
  const ORGANIC = 2;          // wobble (in tiles) in which blocks are used first, so the outline isn't a neat oval
  const MAIN_BONUS = 3;       // how much a building likes a spot on the boulevard (in tiles of distance)
  const SNUG = 1.2;           // bonus per side that closes up to a neighbour or a block corner
  const CONSOLIDATE = 0.5;    // empty used blocks filled less than this (share of the block), if their buildings fit elsewhere
  const SIGN_MARGIN = 5;      // tiles to keep free around the welcome sign (app rule)
  const SIGN_GAP = 4;         // empty tiles between the sign's free zone and the city
  const ENTRANCE = true;      // run the boulevard on up to the welcome sign's free zone
  const PARK_FROM = 20;       // a city of this many buildings or more gets a park in the centre (on the boulevard) …
  const PARK_SCALE = 2;       // … as big as this many of its biggest buildings …
  const PARK_MIN = [5, 4];    // … but at least this size (tiles; along and across its street), and never bigger than a block
  // ---------------------------------------------------------------------------------------

  const KEY = 'sc-tweaks:layout';
  const isOn = () => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } };
  const setOn = (v) => { try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch {} };

  // ---------- access the app's own helpers (found by the core script, savings-city-core) ----------
  async function app() {
    if (!window.scCore) throw new Error('savings-city-core is missing');
    const m = await window.scCore.app();
    if (typeof m.A !== 'function') throw new Error('app internals changed (new build?)');
    return m;
  }

  // ---------- layout ----------
  // Facing = side of the front door: 0=N 1=E 2=S 3=W.
  const DEFAULTS = { GAP, DENSE_FLOORS, BLOCK_W, BLOCK_D, SHIFT, STRETCH, ORGANIC, MAIN_BONUS, SNUG, CONSOLIDATE, SIGN_GAP, ENTRANCE, PARK_FROM, PARK_SCALE };
  function layout(m, projects, o = DEFAULTS) {
    const { GAP, DENSE_FLOORS, BLOCK_W, BLOCK_D, SHIFT, STRETCH, ORGANIC, MAIN_BONUS, SNUG, CONSOLIDATE, SIGN_GAP, ENTRANCE, PARK_FROM, PARK_SCALE } = { ...DEFAULTS, ...o };
    const placed = m.v(projects);                       // only projects that are on the map
    if (!placed.length || !placed[0].fp || typeof placed[0].fp.w !== 'number') throw new Error('unexpected footprint data');
    const byId = new Map(projects.map((p) => [p.id, p]));
    const floors = (p) => { try { const f = m.w(p); if (typeof f === 'number') return f; } catch {} return 1; };
    const hours = (p) => (p.time_spent_ai == null ? 0 : (p.time_estimated_no_ai || 0) - p.time_spent_ai);
    const cellsOf = (fp) => {
      try { const c = m.S(fp); if (Array.isArray(c) && c.length) return c; } catch {}
      const c = []; for (let x = 0; x < fp.w; x++) for (let y = 0; y < fp.d; y++) c.push([x, y]); return c;
    };
    const tk = (x, y) => x + ',' + y;
    // small deterministic pseudo-random number in [0,1) per string, so the layout is stable
    const rand = (str) => { let h = 2166136261;
      for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
      return ((h >>> 0) % 100000) / 100000; };

    const items = placed.map((b) => {
      const p = byId.get(b.id), base = b.fp.base ?? b.fp;
      // the four rotations: size, cells and door edges relative to the corner (doors move with the building)
      const rots = [0, 1, 2, 3].map((f) => {
        const fp = m.A(base, f);
        const doors = m.a(0, 0, base, f).map((k) => { const [x, y, t] = k.split(','); return [+x, +y, t]; });
        return { f, w: fp.w, d: fp.d, cells: cellsOf(fp), doors };
      });
      return { id: String(b.id), base, rots, floors: floors(p), hours: hours(p), oldX: b.gx, oldY: b.gy };
    });
    items.sort((a, b) => b.floors - a.floors || b.hours - a.hours || a.id.localeCompare(b.id));   // tallest first

    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const ox = mean(items.map((i) => i.oldX)), oy = mean(items.map((i) => i.oldY));   // where the city stood

    // The central park: a lot with no door and no building, placed first (so it gets the best spot on
    // the boulevard, in the middle), as big as PARK_SCALE of the biggest buildings. The landmarks
    // script lays it out (scAutoLayout.park).
    let park = null;
    if (items.length >= PARK_FROM) {
      const biggest = Math.max(...items.map((it) => it.rots[0].cells.length));
      const maxW = Math.min(...BLOCK_W), maxD = BLOCK_D[0];
      const area = Math.max(PARK_MIN[0] * PARK_MIN[1], PARK_SCALE * biggest);
      const pd = Math.min(maxD, Math.max(PARK_MIN[1], Math.round(Math.sqrt(area / 1.4))));
      const pw = Math.min(maxW, Math.max(PARK_MIN[0], Math.ceil(area / pd)));
      const rots = [0, 1, 2, 3].map((f) => {
        const w = f % 2 ? pd : pw, d = f % 2 ? pw : pd, cells = [];
        for (let x = 0; x < w; x++) for (let y = 0; y < d; y++) cells.push([x, y]);
        return { f, w, d, cells, doors: [] };
      });
      park = { id: 'sc-park', park: true, rots, floors: 0, hours: 0 };
      items.unshift(park);
    }

    // Welcome sign: its free zone, and which way the boulevard runs (towards where the city stood).
    const sign = Array.isArray(m.n) ? m.n : [];
    let zone = null, horiz = true, dir = 1;
    if (sign.length) {
      zone = { x0: Math.min(...sign.map((t) => t[0])) - SIGN_MARGIN, x1: Math.max(...sign.map((t) => t[0])) + SIGN_MARGIN,
        y0: Math.min(...sign.map((t) => t[1])) - SIGN_MARGIN, y1: Math.max(...sign.map((t) => t[1])) + SIGN_MARGIN };
      zone.cx = (zone.x0 + zone.x1 + 1) / 2; zone.cy = (zone.y0 + zone.y1 + 1) / 2;
      const dx = ox - zone.cx, dy = oy - zone.cy;
      horiz = Math.abs(dx) >= Math.abs(dy);
      dir = (horiz ? dx : dy) >= 0 ? 1 : -1;
    }

    // ---- 1. street plan, in plan coordinates: u along the boulevard, v across (boulevard = lines v 0 and 1)
    const NU = 9;
    const us = [-Math.floor(BLOCK_W[0] / 2)];
    for (let i = 0, u = us[0]; i < NU; i++) us.push(u += BLOCK_W[i % BLOCK_W.length]);
    for (let i = 1, u = us[0]; i <= NU; i++) us.unshift(u -= BLOCK_W[i % BLOCK_W.length]);
    const vs = [0, 1];
    for (let i = 0, v = 0; i < BLOCK_D.length; i++) vs.unshift(v -= BLOCK_D[i]);
    for (let i = 0, v = 1; i < BLOCK_D.length; i++) vs.push(v += BLOCK_D[i]);
    const toWorld = (u0, u1, v0, v1) => (horiz ? { x0: u0, x1: u1, y0: v0, y1: v1 } : { x0: v0, x1: v1, y0: u0, y1: u1 });

    const blocks = [];
    const medianJ = vs.indexOf(0);
    for (let j = 0; j + 1 < vs.length; j++) {
      // the rows along the boulevard share its crossings; further out each row of blocks is shifted
      // a little (T-junctions instead of one rigid grid)
      const ring = j < medianJ ? medianJ - 1 - j : j - medianJ - 1;
      const shift = ring >= 1 ? Math.round((2 * rand('row' + j) - 1) * SHIFT) : 0;
      for (let i = 0; i + 1 < us.length; i++) {
      const v0 = vs[j], v1 = vs[j + 1];
      const b = { i, j, ...toWorld(us[i] + shift, us[i + 1] + shift, v0, v1), median: v0 === 0 && v1 === 1, items: [], used: 0 };
      b.area = (b.x1 - b.x0) * (b.y1 - b.y0);
      // which door side looks out on the boulevard (−1: none)
      b.mainSide = v1 === 0 ? (horiz ? 2 : 1) : v0 === 1 ? (horiz ? 0 : 3) : -1;
      // road edges along each side, by facing (0=N 1=E 2=S 3=W)
      const n = [], e = [], s = [], w = [];
      for (let x = b.x0; x < b.x1; x++) { n.push(`${x},${b.y0},h`); s.push(`${x},${b.y1},h`); }
      for (let y = b.y0; y < b.y1; y++) { w.push(`${b.x0},${y},v`); e.push(`${b.x1},${y},v`); }
      b.sides = [new Set(n), new Set(e), new Set(s), new Set(w)];
      blocks.push(b);
      }
    }
    // blocks that touch (at a side or a corner) share road
    const touch = (a, b) => a !== b && a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

    // ---- 2. lots
    const occ = new Map();        // tile → building id
    const near = new Map();       // tile → number of buildings in the same block within GAP of it
    const nearLow = new Map();    // the same, counting only buildings below DENSE_FLOORS
    const dense = (it) => it.floors >= DENSE_FLOORS;   // tall buildings may stand wall to wall
    const inBlock = (b, x, y) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;

    // score of a building centre: distance from the plan's centre, stretched along the boulevard
    const dist = (mx, my) => { const u = horiz ? mx : my, v = (horiz ? my : mx) - 0.5; return Math.hypot(u * STRETCH, v); };

    function bestSpot(it, allowed) {
      let best = null;
      for (const b of blocks) {
        if (b.median || !allowed(b)) continue;
        const bw = b.x1 - b.x0, bd = b.y1 - b.y0;
        for (const r of it.rots) {
          if (r.w > bw || r.d > bd) continue;
          const f = r.f;
          // positions flush against side f of the block
          const spots = [];
          if (f === 0 || f === 2) { const gy = f === 0 ? b.y0 : b.y1 - r.d; for (let gx = b.x0; gx <= b.x1 - r.w; gx++) spots.push([gx, gy]); }
          else { const gx = f === 3 ? b.x0 : b.x1 - r.w; for (let gy = b.y0; gy <= b.y1 - r.d; gy++) spots.push([gx, gy]); }
          for (const [gx, gy] of spots) {
            let ok = true;
            const keepOut = dense(it) ? nearLow : near;
            for (const [a, c] of r.cells) { const k = tk(gx + a, gy + c); if (occ.has(k) || keepOut.has(k)) { ok = false; break; } }
            if (!ok) continue;
            if (!r.doors.every(([x, y, t]) => b.sides[f].has(`${x + gx},${y + gy},${t}`))) continue;
            let score = dist(gx + r.w / 2 - 0.5, gy + r.d / 2 - 0.5);
            if (f === b.mainSide) score -= MAIN_BONUS;
            // snug: the tiles just beside the building along its street are a block end, a neighbour or its gap
            const ends = f === 0 || f === 2
              ? [[gx - 1, f === 0 ? gy : gy + r.d - 1], [gx + r.w, f === 0 ? gy : gy + r.d - 1]]
              : [[f === 3 ? gx : gx + r.w - 1, gy - 1], [f === 3 ? gx : gx + r.w - 1, gy + r.d]];
            for (const [x, y] of ends) if (!inBlock(b, x, y) || near.has(tk(x, y))) score -= SNUG;
            score += 1e-4 * (Math.abs(gx) + Math.abs(gy) + f);   // deterministic tie-break
            if (!best || score < best.score) best = { score, b, r, gx, gy };
          }
        }
      }
      return best;
    }

    // mark (+1) or unmark (−1) a building's tiles and the gap around it (inside its own block only)
    const bump = (m, k, d) => { const n = (m.get(k) || 0) + d; n ? m.set(k, n) : m.delete(k); };
    function mark(it, d) {
      const b = it.block;
      for (const [a, c] of it.rot.cells) {
        const x = it.gx + a, y = it.gy + c;
        d > 0 ? occ.set(tk(x, y), it.id) : occ.delete(tk(x, y));
        for (let dx = -GAP; dx <= GAP; dx++) for (let dy = -GAP; dy <= GAP; dy++) {
          if (!inBlock(b, x + dx, y + dy)) continue;
          const k = tk(x + dx, y + dy); bump(near, k, d); if (!dense(it)) bump(nearLow, k, d);
        }
      }
    }
    function put(it, s) {
      Object.assign(it, { gx: s.gx, gy: s.gy, facing: s.r.f, block: s.b, rot: s.r });
      s.b.items.push(it); s.b.used += s.r.cells.length;
      mark(it, 1);
    }
    function take(it) {
      mark(it, -1);
      const b = it.block;
      b.items.splice(b.items.indexOf(it), 1); b.used -= it.rot.cells.length;
      it.block = null;
    }

    // Only the k blocks nearest the centre may be built on: the smallest k that holds every building
    // (binary search), so the outer blocks fill up too instead of getting a house here and there.
    const nearest = blocks.filter((b) => !b.median)
      .map((b) => ({ b, s: dist((b.x0 + b.x1) / 2 - 0.5, (b.y0 + b.y1) / 2 - 0.5) + ORGANIC * rand('block' + b.i + ',' + b.j) }))
      .sort((p, q) => p.s - q.s).map((p) => p.b);
    const placeAll = (k) => {
      occ.clear(); near.clear(); nearLow.clear();
      for (const b of blocks) { b.items = []; b.used = 0; }
      const allowed = new Set(nearest.slice(0, k));
      for (const it of items) {
        const s = bestSpot(it, (b) => allowed.has(b));
        if (!s) return false;
        put(it, s);
      }
      return true;
    };
    let lo = 1, hi = nearest.length;
    if (!placeAll(hi)) throw new Error('no room for all buildings');
    while (lo < hi) { const mid = (lo + hi) >> 1; if (placeAll(mid)) hi = mid; else lo = mid + 1; }
    placeAll(hi);

    // which blocks get roads: used ones, plus the boulevard next to them
    const isUsed = (b) => b.items.length > 0 || b.spare;
    const roadBlocks = () => blocks.filter((b) => isUsed(b) || (b.median && blocks.some((n) => isUsed(n) && touch(b, n)
      && Math.min(b.x1, n.x1) - Math.max(b.x0, n.x0) + Math.min(b.y1, n.y1) - Math.max(b.y0, n.y0) > 0)));   // along a side
    // the road blocks form one piece (blocks touching at a side or a corner share road)
    const connected = (list) => {
      if (!list.length) return true;
      const seen = new Set([list[0]]), st = [list[0]];
      while (st.length) { const b = st.pop(); for (const n of list) if (!seen.has(n) && touch(b, n)) { seen.add(n); st.push(n); } }
      return seen.size === list.length;
    };

    // ---- 3. consolidation: empty thinly used blocks whose buildings fit in the other used blocks
    for (let changed = true, guard = 0; changed && guard < 40; guard++) {
      changed = false;
      const thin = blocks.filter((b) => isUsed(b) && b.used / b.area < CONSOLIDATE && !b.items.some((it) => it.park)).sort((a, b) => a.used / a.area - b.used / b.area);
      for (const b of thin) {
        const moving = [...b.items];
        const was = moving.map((it) => ({ b, r: it.rot, gx: it.gx, gy: it.gy }));
        for (const it of moving) take(it);
        const moved = [];
        for (const it of moving) {
          const s = bestSpot(it, (o) => o !== b && isUsed(o));
          if (!s) break;
          put(it, s); moved.push(it);
        }
        if (moved.length === moving.length && connected(roadBlocks())) { changed = true; break; }
        // didn't work out: put everything back where it was
        for (const it of moved) take(it);
        moving.forEach((it, n) => put(it, was[n]));
      }
    }

    // the park takes the room the public buildings (landmarks) would have had: the nearest empty
    // block beside the city (sharing a side) is kept empty, with its roads
    if (park) {
      const side = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0;
      const spare = nearest.find((b) => !isUsed(b) && blocks.some((n) => n.items.length && touch(b, n) && side(b, n)));
      if (spare) spare.spare = true;
    }

    // ---- 4. roads: the sides of every block in use
    const roads = new Set();
    for (const b of roadBlocks()) for (const side of b.sides) for (const k of side) roads.add(k);

    // ---- 5. move it all next to the welcome sign
    const rb = roadBlocks();
    const ext = { x0: Math.min(...rb.map((b) => b.x0)), x1: Math.max(...rb.map((b) => b.x1)),
      y0: Math.min(...rb.map((b) => b.y0)), y1: Math.max(...rb.map((b) => b.y1)) };
    let dx, dy;
    const entrance = [];
    if (zone) {
      const across = Math.round((horiz ? zone.cy : zone.cx) - 0.5);       // boulevard median lines up with the sign
      if (horiz) {
        dy = across;
        dx = dir > 0 ? zone.x1 + 1 + SIGN_GAP - ext.x0 : zone.x0 - SIGN_GAP - ext.x1;
        if (ENTRANCE) {   // the two carriageways up to the zone, joined at the end (a loop, not a dead end)
          const [a, z] = dir > 0 ? [zone.x1 + 2, ext.x0 + dx] : [ext.x1 + dx, zone.x0 - 1];
          if (a < z) { for (let x = a; x < z; x++) entrance.push(`${x},${dy},h`, `${x},${dy + 1},h`);
            entrance.push(`${dir > 0 ? a : z},${dy},v`); }
        }
      } else {
        dx = across;
        dy = dir > 0 ? zone.y1 + 1 + SIGN_GAP - ext.y0 : zone.y0 - SIGN_GAP - ext.y1;
        if (ENTRANCE) {
          const [a, z] = dir > 0 ? [zone.y1 + 2, ext.y0 + dy] : [ext.y1 + dy, zone.y0 - 1];
          if (a < z) { for (let y = a; y < z; y++) entrance.push(`${dx},${y},v`, `${dx + 1},${y},v`);
            entrance.push(`${dx},${dir > 0 ? a : z},h`); }
        }
      }
    } else { dx = Math.round(ox); dy = Math.round(oy); }

    const out = new Set(entrance);
    for (const k of roads) { const [x, y, t] = k.split(','); out.add(`${+x + dx},${+y + dy},${t}`); }
    for (const it of items) { it.gx += dx; it.gy += dy; }

    // every front door must touch a road
    for (const it of items) for (const [x, y, t] of it.rot.doors)
      if (!out.has(`${x + it.gx},${y + it.gy},${t}`)) { console.warn('[auto-layout] door without road', it.id); break; }

    const pos = new Map(items.map((it) => [it.id, it]));
    const newProjects = projects.map((p) => {
      const it = pos.get(String(p.id));
      return it ? { ...p, gx: it.gx, gy: it.gy, facing: it.facing } : p;
    });
    // the park's lot (world tiles) and the side its front is on (0=N 1=E 2=S 3=W)
    const parkLot = park && park.block ? { x0: park.gx, y0: park.gy, x1: park.gx + park.rot.w, y1: park.gy + park.rot.d, facing: park.facing } : null;
    return { projects: newProjects, roads: [...out], park: parkLot };
  }

  // ---------- fetch interception ----------
  const realFetch = window.fetch.bind(window);
  // For checking by hand: scAutoLayout.preview({ STRETCH: 0.8, … }) → the layout
  // for the server's city with other settings (also when the layout is off).
  window.scAutoLayout = {
    park: null,     // the central park's lot ({ x0, y0, x1, y1, facing }, world tiles) while the layout is on
    async preview(settings) { const data = await (await realFetch('/api/city')).json(); return layout(await app(), data.projects, settings); },
  };
  const apiPath = (input) => {
    try { return new URL(typeof input === 'string' ? input : input.url, location.href).pathname; } catch { return ''; }
  };

  window.fetch = async function (input, init) {
    if (!isOn()) return realFetch(input, init);
    const path = apiPath(input);
    const method = ((init && init.method) || (typeof input === 'object' && input.method) || 'GET').toUpperCase();

    // Block saving positions/roads/water while showing the generated layout.
    if (/\/api\/(roads$|water$|projects\/[^/]+\/placement$)/.test(path) && method !== 'GET') {
      alert('Automatische indeling staat aan: verplaatsen, wegen bouwen en water graven worden niet opgeslagen.\nZet de indeling uit om de stad te bewerken.');
      throw new TypeError('blocked by auto-layout userscript');
    }

    const res = await realFetch(input, init);
    if (method !== 'GET' || !res.ok) return res;
    if (path === '/api/city/changes') {
      // updates while the page is open: never let water come back
      try {
        const data = await res.clone().json();
        if (!data || data.water == null) return res;
        const water = Array.isArray(data.water) ? [] : { ...data.water, add: [] };
        return new Response(JSON.stringify({ ...data, water }), { status: res.status, statusText: res.statusText, headers: res.headers });
      } catch { return res; }
    }
    if (path !== '/api/city') return res;
    try {
      const data = await res.clone().json();
      if (!Array.isArray(data.projects) || !Array.isArray(data.roads)) return res;
      const out = layout(await app(), data.projects);
      window.scAutoLayout.park = out.park;
      const body = JSON.stringify({ ...data, projects: out.projects, roads: out.roads, water: [] });
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      console.warn('[auto-layout] left the city as is:', e);
      return res;
    }
  };

  // ---------- toolbar button ----------
  const SVG = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="g-ico" aria-hidden="true"';
  const ICON_GRID = `<svg ${SVG}><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>`;
  const ICON_HAND = `<svg ${SVG}><path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>`;

  function makeButton() {
    const on = isOn();
    const label = on ? 'Eigen indeling tonen' : 'Automatische indeling';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn small';
    btn.id = 'sc-layout-toggle';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = '<b class="s-bg"></b>' + (on ? ICON_HAND : ICON_GRID);
    btn.addEventListener('click', () => { setOn(!on); location.reload(); });
    return btn;
  }
  function ensureButton() {
    if (document.getElementById('sc-layout-toggle')) return;
    const row = document.querySelector('.hz-tr .menu-mini');
    if (row) row.appendChild(makeButton());
  }
  const start = () => {
    ensureButton();
    new MutationObserver(ensureButton).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
