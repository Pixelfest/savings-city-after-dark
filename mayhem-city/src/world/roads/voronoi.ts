/**
 * The "old town" generator: scattered centre points, streets halfway between them. It only
 * produces a road graph; from then on the graph is the town.
 */
import { area, centroid, clip, dist, lerp, positive, type Point } from '../../core/geometry2d';
import { validateRoads, type RoadGraph, type TownSpec } from '../../core/roads';
import type { Rng } from '../../core/rng';
import { deriveTown, junctionStats } from './derive';

/** What every generated town must satisfy; a layout that does not is drawn again. */
export const LIMITS = { maxArms: 4, sharpest: 45, shortest: 18 };
const SPACING = 60;
/** Radius of a town with 100 lots, in metres. */
const RADIUS_100 = 185;
const ATTEMPTS = 40;

function convexHull(points: Point[]): Point[] {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) =>
    list
      .reduce<Point[]>((h, p) => {
        const turn = (a: Point, b: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1]) <= 0) h.pop();
        h.push(p);
        return h;
      }, [])
      .slice(0, -1);
  return [...half(sorted), ...half(sorted.slice().reverse())];
}

function cells(rng: Rng, radius: number): Point[][] {
  let sites: Point[] = [];
  for (let t = 0; t < 4000; t++) {
    const q: Point = [rng.range(-radius, radius), rng.range(-radius, radius)];
    const d = Math.hypot(...q);
    const min = SPACING * (0.8 + 0.35 * (d / radius)); // denser in the middle
    if (d < radius && sites.every((s) => dist(s, q) > min)) sites.push(q);
  }
  const rim: Point[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const d = radius * rng.range(0.98, 1.2);
    rim.push([Math.cos(a) * d, Math.sin(a) * d]);
  }
  const hull = positive(convexHull(rim));
  const voronoi = () =>
    sites.map((s) => {
      let shape = { p: hull, street: hull.map(() => true) };
      for (const t of sites) {
        if (t === s) continue;
        const n: Point = [t[0] - s[0], t[1] - s[1]];
        const m = lerp(s, t, 0.5);
        shape = clip(shape, n, n[0] * m[0] + n[1] * m[1]);
      }
      return shape.p;
    });
  sites = voronoi().map(centroid); // one Lloyd relaxation: evens the cells out
  return voronoi();
}

/** The cells' edges as a graph, with corners closer than `min` merged into one. */
function graphOf(polygons: Point[][], min: number): { nodes: Point[]; edges: [number, number][] } {
  const points: Point[] = [];
  const ids = new Map<string, number>();
  const key = (q: Point) => `${Math.round(q[0] * 10)},${Math.round(q[1] * 10)}`;
  const id = (q: Point) => {
    if (!ids.has(key(q))) {
      ids.set(key(q), points.length);
      points.push([q[0], q[1]]);
    }
    return ids.get(key(q))!;
  };
  const raw: [number, number][] = [];
  for (const p of polygons) p.forEach((q, i) => raw.push([id(q), id(p[(i + 1) % p.length])]));
  const parent = points.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const count = points.map(() => 1);
  for (let again = true; again; ) {
    again = false;
    for (const [a, b] of raw) {
      const i = find(a);
      const j = find(b);
      if (i === j || dist(points[i], points[j]) >= min) continue;
      points[i] = lerp(points[i], points[j], count[j] / (count[i] + count[j]));
      count[i] += count[j];
      parent[j] = i;
      again = true;
    }
  }
  const used = new Map<number, number>();
  const nodes: Point[] = [];
  const index = (i: number) => {
    if (!used.has(i)) {
      used.set(i, nodes.length);
      nodes.push(points[i]);
    }
    return used.get(i)!;
  };
  const edges = new Map<string, [number, number]>();
  for (const [a, b] of raw) {
    const i = find(a);
    const j = find(b);
    if (i === j) continue;
    const e: [number, number] = [index(i), index(j)];
    edges.set([...e].sort((x, y) => x - y).join('-'), e);
  }
  return { nodes, edges: [...edges.values()] };
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

function attempt(rng: Rng, radius: number): RoadGraph {
  const { nodes, edges } = graphOf(cells(rng, radius), 20);
  return {
    nodes: nodes.map((p, i) => ({ id: `n${i}`, x: round1(p[0]), z: round1(p[1]) })),
    edges: edges.map(([a, b]) => ({ a: `n${a}`, b: `n${b}`, type: 'normal' })),
    lotArea: 800,
  };
}

function meetsLimits(graph: RoadGraph): boolean {
  const s = junctionStats(graph);
  return s.maxArms <= LIMITS.maxArms && s.sharpest >= LIMITS.sharpest && s.shortest >= LIMITS.shortest && validateRoads(graph).length === 0;
}

/** One square in the middle and three parks spread around it. */
function landUses(graph: RoadGraph, rng: Rng, radius: number): NonNullable<RoadGraph['areas']> {
  const free = deriveTown(graph, 0)
    .blocks.map((b) => centroid(b.outline))
    .filter((c) => Number.isFinite(c[0]));
  const take = (to: Point): Point => {
    free.sort((a, b) => dist(a, to) - dist(b, to));
    return free.shift()!;
  };
  const mark = (p: Point, use: 'park' | 'square') => ({ x: round1(p[0]), z: round1(p[1]), use });
  const areas = [mark(take([0, 0]), 'square')];
  const start = rng.range(0, Math.PI * 2);
  for (let i = 0; i < 3; i++) {
    const a = start + i * 2.1;
    areas.push(mark(take([Math.cos(a) * radius * 0.5, Math.sin(a) * radius * 0.5]), 'park'));
  }
  return areas;
}

/** A town with about `spec.lots` lots. The same rng state gives the same town. */
export function generateTown(rng: Rng, spec: TownSpec, lotSeed: number): RoadGraph {
  const radius = RADIUS_100 * Math.sqrt(spec.lots / 100);
  let graph: RoadGraph | null = null;
  for (let n = 0; n < ATTEMPTS && !graph; n++) {
    const candidate = attempt(rng.fork(`attempt:${n}`), radius);
    if (meetsLimits(candidate)) graph = candidate;
  }
  if (!graph) throw new Error(`No street layout within the junction limits in ${ATTEMPTS} attempts`);
  graph.areas = landUses(graph, rng.fork('areas'), radius);

  // Tune the lot size until the town has about the wanted number of lots, and keep it.
  let lo = 150;
  let hi = 4000;
  let best = graph.lotArea;
  let miss = Infinity;
  for (let i = 0; i < 16; i++) {
    const lotArea = Math.round((lo + hi) / 2);
    const count = deriveTown({ ...graph, lotArea }, lotSeed).lots.length;
    if (Math.abs(count - spec.lots) < miss) {
      miss = Math.abs(count - spec.lots);
      best = lotArea;
    }
    if (count > spec.lots) lo = lotArea;
    else hi = lotArea;
  }
  graph.lotArea = best;
  return graph;
}

/** Total lot ground, for checks. */
export const lotGround = (lots: { points: Point[] }[]): number => lots.reduce((s, l) => s + Math.abs(area(l.points)), 0);
