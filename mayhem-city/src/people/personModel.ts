import * as THREE from 'three';
import type { Rng } from '../core/rng';

/**
 * How one person looks. Everything is generated from a seed, so the same person looks the same
 * on every run. The model is built from separate named parts (head, torso, arms, legs…) so they
 * can later come apart, go ragdoll or be hit one by one.
 */
export interface PersonLook {
  /** Metres, feet to top of head. */
  height: number;
  /** Width factor: 0.85 slim … 1.25 broad. */
  build: number;
  skin: number;
  shirt: number;
  pants: number;
  shoes: number;
  hair: number;
  hairStyle: 'bald' | 'short' | 'long' | 'cap';
  /** Only for the cap. */
  cap: number;
}

const SKIN = [0xffdbac, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0x5c3a1e];
const SHIRT = [0xd94f4f, 0x3f7fd9, 0x46a35a, 0xf2c14e, 0xffffff, 0x2b2b2b, 0x8e5bd1, 0xf28c3a, 0x4fc4c4, 0xa4a4a4];
const PANTS = [0x2c3e66, 0x3b3b3b, 0x6b5a45, 0x1f1f1f, 0x4a5d3a, 0x8a8f99];
const SHOES = [0x1a1a1a, 0x5a3b22, 0xeeeeee, 0x7a1f1f];
const HAIR = [0x1b1209, 0x3b2414, 0x6e4a26, 0xc9a25a, 0x8a3b1a, 0x9a9a9a];
const CAPS = [0xc0392b, 0x2c6fbb, 0x222222, 0xf1c40f];

export function randomLook(rng: Rng): PersonLook {
  return {
    height: rng.range(1.58, 1.96),
    build: rng.range(0.85, 1.25),
    skin: rng.pick(SKIN),
    shirt: rng.pick(SHIRT),
    pants: rng.pick(PANTS),
    shoes: rng.pick(SHOES),
    hair: rng.pick(HAIR),
    hairStyle: rng.pick(['bald', 'short', 'short', 'long', 'cap'] as const),
    cap: rng.pick(CAPS),
  };
}

/** Body proportions, in metres, for a look. */
export function personDims(look: PersonLook) {
  const H = look.height;
  const b = look.build;
  const legH = 0.47 * H;
  const torsoH = 0.32 * H;
  const neckH = 0.03 * H;
  const headR = 0.08 * H;
  const torsoTop = legH + torsoH;
  return {
    legH,
    legW: 0.075 * H * b,
    torsoH,
    torsoW: 0.25 * H * b,
    torsoD: 0.13 * H * b,
    torsoTop,
    armL: 0.3 * H,
    armW: 0.055 * H * b,
    handL: 0.06 * H,
    neckH,
    headR,
    headY: torsoTop + neckH + headR,
    /** Eye height above the feet, for the first-person camera. */
    eyeY: torsoTop + neckH + headR * 1.15,
  };
}

const BOX = new THREE.BoxGeometry(1, 1, 1);
const HEAD = new THREE.IcosahedronGeometry(1, 0);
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

function part(name: string, geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, flatMaterial(color));
  m.name = name;
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** A low-poly person, feet at the origin, facing -z. */
export function buildPerson(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const H = look.height;
  const g = new THREE.Group();
  g.name = 'person';
  g.userData.look = look;

  const legX = d.legW / 2 + 0.012 * H;
  const shoeH = 0.04 * H;
  for (const [side, sx] of [['L', -1], ['R', 1]] as const) {
    g.add(part(`leg${side}`, BOX, look.pants, sx * legX, shoeH + (d.legH - shoeH) / 2, 0, d.legW, d.legH - shoeH, d.legW * 1.05));
    g.add(part(`shoe${side}`, BOX, look.shoes, sx * legX, shoeH / 2, -0.02 * H, d.legW * 1.1, shoeH, d.legW * 1.7));
    const armX = d.torsoW / 2 + d.armW / 2 + 0.004 * H;
    const armTop = d.torsoTop - 0.01 * H;
    g.add(part(`arm${side}`, BOX, look.shirt, sx * armX, armTop - d.armL / 2, 0, d.armW, d.armL, d.armW));
    g.add(part(`hand${side}`, BOX, look.skin, sx * armX, armTop - d.armL - d.handL / 2, 0, d.armW * 0.9, d.handL, d.armW * 0.9));
  }
  g.add(part('hips', BOX, look.pants, 0, d.legH, 0, d.torsoW * 0.92, 0.06 * H, d.torsoD * 0.95));
  g.add(part('torso', BOX, look.shirt, 0, d.legH + d.torsoH / 2, 0, d.torsoW, d.torsoH, d.torsoD));
  g.add(part('neck', BOX, look.skin, 0, d.torsoTop + d.neckH / 2, 0, d.headR * 0.8, d.neckH * 1.4, d.headR * 0.8));
  g.add(part('head', HEAD, look.skin, 0, d.headY, 0, d.headR, d.headR * 1.1, d.headR));
  g.add(part('nose', BOX, look.skin, 0, d.headY - d.headR * 0.1, -d.headR * 0.95, d.headR * 0.22, d.headR * 0.3, d.headR * 0.3));

  const r = d.headR;
  if (look.hairStyle === 'short' || look.hairStyle === 'long')
    g.add(part('hair', HEAD, look.hair, 0, d.headY + r * 0.35, r * 0.08, r * 1.08, r * 0.8, r * 1.08));
  if (look.hairStyle === 'long')
    g.add(part('hairBack', BOX, look.hair, 0, d.headY - r * 0.4, r * 0.65, r * 1.9, r * 2.0, r * 0.5));
  if (look.hairStyle === 'cap') {
    g.add(part('cap', HEAD, look.cap, 0, d.headY + r * 0.45, 0, r * 1.1, r * 0.65, r * 1.1));
    g.add(part('capBrim', BOX, look.cap, 0, d.headY + r * 0.35, -r * 1.05, r * 1.4, r * 0.12, r * 0.9));
  }
  return g;
}
