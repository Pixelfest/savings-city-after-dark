import * as THREE from 'three';
import type { HairStyle } from '../core/city';
import type { PersonLook } from './look';

/**
 * Shared building blocks for person models. Geometries are unit shapes (1 wide, 1 high, 1 deep,
 * centred) shared by all people and only scaled, so thousands of people cost no extra geometry.
 */
export const BOX = new THREE.BoxGeometry(1, 1, 1);
/** Radius 1: scale with the radius, not the diameter. */
export const BALL = new THREE.IcosahedronGeometry(1, 0);
export const ROUND_BALL = new THREE.IcosahedronGeometry(1, 1);

const frustums = new Map<string, THREE.BufferGeometry>();
/** A box whose top face is `topX` × `topZ` times the size of its bottom face (1 × 1). */
export function frustum(topX: number, topZ = topX): THREE.BufferGeometry {
  const key = `${topX},${topZ}`;
  let g = frustums.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(1, 1, 1);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * topX, p.getY(i), p.getZ(i) * topZ);
    g.computeVertexNormals();
    frustums.set(key, g);
  }
  return g;
}

/** A turned shape from [radius, height] points, bottom to top: radius ≤ 0.5, height -0.5…0.5. */
export function lathe(points: readonly (readonly [number, number])[], sides: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    sides,
  );
}

const materials = new Map<number, THREE.MeshStandardMaterial>();

/** One shared flat-shaded material per colour. */
export function flatMaterial(color: number): THREE.MeshStandardMaterial {
  let m = materials.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85 });
    materials.set(color, m);
  }
  return m;
}

export function part(name: string, geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, flatMaterial(color));
  m.name = name;
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function joint(name: string, x: number, y: number, z = 0): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  return g;
}

/** The round-headed models only have four shapes: the nearest one to a hair style. */
export function roundHeadHair(style: HairStyle): 'bald' | 'short' | 'long' | 'cap' {
  if (style === 'bald') return 'bald';
  if (style === 'cap' || style === 'beanie' || style === 'sunhat') return 'cap';
  return ['long', 'flowing', 'bob', 'clip', 'jaw', 'ponytail', 'pigtails'].includes(style) ? 'long' : 'short';
}

/** Hair or a cap on a head of radius `r` centred at height `y`. */
export function addHair(parent: THREE.Object3D, look: PersonLook, r: number, y: number, ball: THREE.BufferGeometry = BALL): void {
  const shape = roundHeadHair(look.hairStyle);
  if (shape === 'short' || shape === 'long')
    parent.add(part('hair', ball, look.hair, 0, y + r * 0.38, r * 0.1, r * 1.08, r * 0.8, r * 1.08));
  if (shape === 'long') parent.add(part('hairBack', BOX, look.hair, 0, y - r * 0.4, r * 0.65, r * 1.9, r * 2.0, r * 0.5));
  if (shape === 'cap') {
    parent.add(part('cap', ball, look.cap, 0, y + r * 0.48, 0, r * 1.1, r * 0.65, r * 1.1));
    parent.add(part('capBrim', BOX, look.cap, 0, y + r * 0.4, -r * 1.05, r * 1.4, r * 0.12, r * 0.9));
  }
}
