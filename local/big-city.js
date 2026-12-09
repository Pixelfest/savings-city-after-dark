// The big test city: four copies of a city (local/city.json) in a 2 × 2 grid, joined by straight
// connector roads, for testing performance and many buildings. Built in memory by local/server.js
// (served at /big-test-city); nothing is written to disk.
//
//   const { bigCity } = require('./big-city');
//   bigCity({ projects, roads, water })  →  { projects, roads, water }   (4× the projects)
//
// Copy 0 is the original; the others are shifted by a whole city plus a gap, get fresh ids, a
// suffix on the name (" II", " III", " IV") and figures × 0.7…1.3 (seeded, the same every start).
'use strict';

const GAP = 6;                          // free tiles between two copies (connector roads run across)
const SUFFIX = ['', ' II', ' III', ' IV'];

// A small seeded random (mulberry32), so the big city is the same on every start.
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A UUID (v4 layout) from the seeded random: fresh ids, but stable between server starts.
function uuid(rand) {
  const b = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) b[i] = Math.floor(rand() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const parseRoad = (k) => { const [x, y, d] = k.split(','); return { x: +x, y: +y, d }; };

// Road nodes (grid points) of a road set: "x,y,h" joins (x,y)–(x+1,y), "x,y,v" joins (x,y)–(x,y+1).
function nodes(roads) {
  const out = [];
  for (const k of roads) {
    const { x, y, d } = parseRoad(k);
    out.push([x, y], d === 'h' ? [x + 1, y] : [x, y + 1]);
  }
  return out;
}

function bigCity(city) {
  const roads = [...city.roads];
  const water = [...(city.water || [])];
  const placed = city.projects.filter((p) => p.gx != null);
  // Bounds of everything on the grid (buildings get a margin for their footprint).
  const pts = nodes(roads).concat(water.map((k) => k.split(',').map(Number)));
  for (const p of placed) pts.push([p.gx - 3, p.gy - 3], [p.gx + 3, p.gy + 3]);
  const minX = Math.min(...pts.map((q) => q[0])), maxX = Math.max(...pts.map((q) => q[0]));
  const minY = Math.min(...pts.map((q) => q[1])), maxY = Math.max(...pts.map((q) => q[1]));
  const DX = maxX - minX + GAP, DY = maxY - minY + GAP;
  const offsets = [[0, 0], [DX, 0], [0, DY], [DX, DY]];

  const rand = rng(20261209);
  const projects = [];
  const roadSet = new Set();
  const waterSet = new Set();
  offsets.forEach(([ox, oy], i) => {
    for (const p of city.projects) {
      if (i === 0) { projects.push({ ...p }); continue; }
      const f = () => 0.7 + rand() * 0.6;
      projects.push({
        ...p, id: uuid(rand), name: p.name + SUFFIX[i],
        gx: p.gx == null ? null : p.gx + ox, gy: p.gy == null ? null : p.gy + oy,
        time_estimated_no_ai: Math.round(p.time_estimated_no_ai * f()),
        time_spent_ai: Math.round(p.time_spent_ai * f()),
        budget_spent: Math.round(p.budget_spent * f() * 10) / 10,
      });
    }
    for (const k of roads) { const { x, y, d } = parseRoad(k); roadSet.add(`${x + ox},${y + oy},${d}`); }
    for (const k of water) { const [x, y] = k.split(',').map(Number); waterSet.add(`${x + ox},${y + oy}`); }
  });

  // Connector roads: a straight road from the outermost road of one copy to the nearest road of the
  // next copy, on the row (or column) where that is shortest and no building stands in the way.
  const n = nodes(roads);
  const blocked = (x, y) => placed.some((p) => Math.abs(p.gx - x) <= 2 && Math.abs(p.gy - y) <= 2);
  function connector(horizontal) {
    let best = null;
    const lines = new Set(n.map((q) => (horizontal ? q[1] : q[0])));
    for (const l of lines) {
      const along = n.filter((q) => (horizontal ? q[1] : q[0]) === l).map((q) => (horizontal ? q[0] : q[1]));
      const hi = Math.max(...along), lo = Math.min(...along);
      // Way out of this copy (hi → its far edge) and into the next one (its near edge → lo).
      const span = horizontal ? DX : DY;
      const at = (t) => (horizontal ? blocked(t, l) : blocked(l, t));
      let clear = true;
      // Leaving this copy: past its last road on the line, up to its far edge…
      for (let t = hi + 1; t <= (horizontal ? maxX : maxY) && clear; t++) if (at(t)) clear = false;
      // …and entering the next copy: from its near edge up to its first road on the line.
      for (let t = horizontal ? minX : minY; t < lo && clear; t++) if (at(t)) clear = false;
      const len = lo + span - hi;
      if (clear && (!best || len < best.len)) best = { l, hi, lo, len };
    }
    return best;
  }
  const h = connector(true), v = connector(false);
  for (const [ox, oy] of offsets) {
    if (h && ox === 0) for (let x = h.hi; x < h.lo + DX; x++) roadSet.add(`${x + ox},${h.l + oy},h`);
    if (v && oy === 0) for (let y = v.hi; y < v.lo + DY; y++) roadSet.add(`${v.l + ox},${y + oy},v`);
  }
  return { projects, roads: [...roadSet], water: [...waterSet] };
}

module.exports = { bigCity };
