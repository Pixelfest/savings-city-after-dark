/**
 * The road graph: what a city file stores about its streets (and what the editor will edit).
 * Everything else (asphalt, sidewalks, markings, blocks, lots) is derived from it
 * (world/roads/derive.ts).
 */
import { dist, segmentsCross, type Point } from './geometry2d';

/** Road types. `road` and `sidewalk` are widths in metres; the sidewalk is on both sides. */
export const ROAD_TYPES = {
  normal: { road: 6.5, sidewalk: 2 },
} as const;
export type RoadType = keyof typeof ROAD_TYPES;

export const LAND_USES = ['park', 'square'] as const;
export type LandUse = (typeof LAND_USES)[number];

export interface RoadNode {
  id: string;
  x: number;
  z: number;
}

export interface RoadEdge {
  a: string;
  b: string;
  type: RoadType;
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
  /** Target lot size in m²; blocks are cut into lots of about this size. */
  lotArea: number;
  /** The block around each of these points is a park or a square instead of lots. */
  areas?: { x: number; z: number; use: LandUse }[];
}

/** Generate the streets from the seed instead of storing them. */
export interface TownSpec {
  layout: 'voronoi';
  /** About how many lots. */
  lots: number;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateTown(v: unknown): string[] {
  if (!isObj(v)) return ['town: expected an object'];
  const errors: string[] = [];
  if (v.layout !== 'voronoi') errors.push('town.layout: expected "voronoi"');
  if (!isNum(v.lots) || v.lots < 20 || v.lots > 400) errors.push('town.lots: expected a number from 20 to 400');
  return errors;
}

/**
 * All problems with a road graph. Streets must meet in nodes (no crossing in mid-air), be one
 * connected network, and have no dead ends yet.
 */
export function validateRoads(v: unknown): string[] {
  if (!isObj(v) || !Array.isArray(v.nodes) || !Array.isArray(v.edges)) return ['roads: expected an object with nodes and edges'];
  const errors: string[] = [];
  if (!isNum(v.lotArea) || v.lotArea < 100) errors.push('roads.lotArea: expected a number of at least 100');
  const at = new Map<string, Point>();
  v.nodes.forEach((n, i) => {
    if (!isObj(n) || typeof n.id !== 'string' || !isNum(n.x) || !isNum(n.z)) errors.push(`roads.nodes[${i}]: expected { id, x, z }`);
    else if (at.has(n.id)) errors.push(`roads.nodes[${i}].id: duplicate "${n.id}"`);
    else at.set(n.id, [n.x, n.z]);
  });
  const edges: [string, string][] = [];
  const seen = new Set<string>();
  v.edges.forEach((e, i) => {
    if (!isObj(e) || typeof e.a !== 'string' || typeof e.b !== 'string') return void errors.push(`roads.edges[${i}]: expected { a, b, type }`);
    if (!Object.hasOwn(ROAD_TYPES, String(e.type))) errors.push(`roads.edges[${i}].type: expected one of ${Object.keys(ROAD_TYPES).join(', ')}`);
    const a = at.get(e.a);
    const b = at.get(e.b);
    if (!a || !b) return void errors.push(`roads.edges[${i}]: unknown node "${a ? e.b : e.a}"`);
    const key = [e.a, e.b].sort().join(' ');
    if (dist(a, b) < 0.1) errors.push(`roads.edges[${i}]: has no length`);
    else if (seen.has(key)) errors.push(`roads.edges[${i}]: duplicate`);
    else {
      seen.add(key);
      edges.push([e.a, e.b]);
    }
  });
  if (v.areas !== undefined) {
    if (!Array.isArray(v.areas)) errors.push('roads.areas: expected an array');
    else
      v.areas.forEach((a, i) => {
        if (!isObj(a) || !isNum(a.x) || !isNum(a.z) || !(LAND_USES as readonly unknown[]).includes(a.use))
          errors.push(`roads.areas[${i}]: expected { x, z, use: ${LAND_USES.join(' | ')} }`);
      });
  }
  if (errors.length) return errors;

  const next = new Map<string, string[]>([...at.keys()].map((id) => [id, []]));
  for (const [a, b] of edges) {
    next.get(a)!.push(b);
    next.get(b)!.push(a);
  }
  for (const [id, list] of next) if (list.length < 2) errors.push(`roads: node "${id}" is a dead end or unused (not supported yet)`);
  const reached = new Set<string>();
  const todo = [...at.keys()].slice(0, 1);
  while (todo.length) {
    const id = todo.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    todo.push(...next.get(id)!);
  }
  if (reached.size < at.size) errors.push('roads: the streets are not all connected');
  edges.forEach(([a, b], i) => {
    for (const [c, d] of edges.slice(i + 1))
      if (segmentsCross(at.get(a)!, at.get(b)!, at.get(c)!, at.get(d)!)) errors.push(`roads: ${a}-${b} crosses ${c}-${d} without a node`);
  });
  return errors;
}
