/**
 * Flat geometry on the ground plane. A point is [x, z]. A "positive" polygon has a positive
 * shoelace area in (x, z); because z points south, it looks clockwise seen from above.
 */
export type Point = [number, number];

export const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function area(p: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export const positive = (p: Point[]): Point[] => (area(p) < 0 ? p.slice().reverse() : p);

export function centroid(p: readonly Point[]): Point {
  let x = 0;
  let z = 0;
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const c = a[0] * b[1] - b[0] * a[1];
    sum += c;
    x += (a[0] + b[0]) * c;
    z += (a[1] + b[1]) * c;
  }
  return Math.abs(sum) < 1e-9 ? p[0] : [x / (3 * sum), z / (3 * sum)];
}

export function contains(p: readonly Point[], q: Point): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i];
    const b = p[j];
    if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * Moves every edge of a positive polygon inwards by `width` (negative: outwards), joining the
 * moved edges with mitred corners. The result has the same corners in the same order.
 */
export function offsetPolygon(p: readonly Point[], width: number): Point[] {
  const n = p.length;
  return p.map((q, i) => {
    const prev = p[(i + n - 1) % n];
    const next = p[(i + 1) % n];
    const unit = (a: Point, b: Point): Point => {
      const l = dist(a, b) || 1;
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    };
    const u = unit(prev, q);
    const v = unit(q, next);
    // Inward normals of the two edges.
    const a: Point = [-u[1], u[0]];
    const b: Point = [-v[1], v[0]];
    const dot = a[0] * b[0] + a[1] * b[1];
    const k = width / Math.max(0.15, 1 + dot);
    return [q[0] + (a[0] + b[0]) * k, q[1] + (a[1] + b[1]) * k];
  });
}

/** A polygon whose edges remember whether they are on a street. */
export interface Shape {
  p: Point[];
  street: boolean[];
}

/** Keeps the part where `n · point <= d`. The new edge along the cut is not a street. */
export function clip(shape: Shape, n: Point, d: number): Shape {
  const p: Point[] = [];
  const street: boolean[] = [];
  for (let i = 0; i < shape.p.length; i++) {
    const a = shape.p[i];
    const b = shape.p[(i + 1) % shape.p.length];
    const f = shape.street[i];
    const da = n[0] * a[0] + n[1] * a[1] - d;
    const db = n[0] * b[0] + n[1] * b[1] - d;
    if (da <= 0) {
      p.push(a);
      street.push(f);
      if (db > 0) {
        p.push(lerp(a, b, da / (da - db)));
        street.push(false);
      }
    } else if (db <= 0) {
      p.push(lerp(a, b, da / (da - db)));
      street.push(f);
    }
  }
  return { p, street };
}

export interface Box {
  /** Unit vectors along the long and the short side. */
  u: Point;
  v: Point;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  long: number;
  short: number;
}

/** The smallest bounding box lined up with one of the polygon's edges. */
export function orientedBox(p: readonly Point[]): Box | null {
  let best: Box | null = null;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const l = dist(a, b);
    if (l < 1) continue;
    let u: Point = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    let v: Point = [-u[1], u[0]];
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const q of p) {
      const s = q[0] * u[0] + q[1] * u[1];
      const t = q[0] * v[0] + q[1] * v[1];
      u0 = Math.min(u0, s);
      u1 = Math.max(u1, s);
      v0 = Math.min(v0, t);
      v1 = Math.max(v1, t);
    }
    if (v1 - v0 > u1 - u0) {
      [u, v] = [v, u];
      [u0, u1, v0, v1] = [v0, v1, u0, u1];
    }
    const box: Box = { u, v, u0, u1, v0, v1, long: u1 - u0, short: v1 - v0 };
    if (!best || box.long * box.short < best.long * best.short) best = box;
  }
  return best;
}

/** Whether segments ab and cd cross (shared ends do not count). */
export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}
