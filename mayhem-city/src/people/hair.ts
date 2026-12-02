import * as THREE from 'three';
import type { HairStyle } from '../core/city';
import type { PersonLook } from './look';
import { BOX, frustum, joint, part } from './parts';

/**
 * Hair and hats. They are an option on top of a model, never part of it: everything hangs in one
 * group named `headgear` next to the head, and nothing else (rig, body parts, height, capsule,
 * walking) depends on which one it is. Whatever happens to a head can take that group along.
 *
 * Sizes are in head units for the box head (`r`): it spans y -1 to 0.9, x ±0.85, z ±0.9, and -z is
 * the face.
 */

/** A flat piece from `top` down to `bottom`. */
type Panel = (name: string, top: number, bottom: number, x: number, z: number, width: number, depth: number) => void;
type Build = (panel: Panel, g: THREE.Group, look: PersonLook, r: number, y: number) => void;

const WHITE = 0xf2f2ee;

const crown = (panel: Panel) => panel('hair', 1.2, 0.8, 0, 0, 1.84, 1.94);
const back = (panel: Panel, bottom: number) => panel('hairBack', 0.85, bottom, 0, 0.91, 1.84, 0.15);
const sides = (panel: Panel, bottom: number, z = 0.425, depth = 0.95) => {
  panel('hairSideL', 0.85, bottom, -0.87, z, 0.1, depth);
  panel('hairSideR', 0.85, bottom, 0.87, z, 0.1, depth);
};
const fringe = (panel: Panel, bottom: number, x = 0, width = 1.84) => panel('fringe', 0.85, bottom, x, -0.92, width, 0.1);

/** Tied high at the back, the tail angled away from the neck. */
function tail(parent: THREE.Object3D, look: PersonLook, r: number, y: number): void {
  const end = joint('ponytail', 0, y + r * 0.4, r * 1.1);
  end.rotation.x = -0.35;
  end.add(part('tail', frustum(1.5), look.hair, 0, -r * 0.95, 0, r * 0.45, r * 1.9, r * 0.36));
  parent.add(part('hairTie', BOX, look.cap, 0, y + r * 0.4, r * 1.1, r * 0.5, r * 0.3, r * 0.3), end);
}

const HAIR: Record<HairStyle, Build> = {
  bald: () => {},
  short: (panel) => {
    crown(panel);
    back(panel, -0.6);
    sides(panel, -0.1);
  },
  long: (panel) => {
    crown(panel);
    back(panel, -1.25);
    sides(panel, -0.75);
  },
  /** Short, standing up at the front. */
  quiff: (panel) => {
    crown(panel);
    back(panel, -0.55);
    sides(panel, -0.05);
    panel('tuft', 1.42, 1.15, -0.1, -0.48, 1.45, 0.85);
  },
  cropped: (panel) => {
    crown(panel);
    back(panel, -0.5);
    sides(panel, 0.05);
    fringe(panel, 0.6);
  },
  spikes: (panel) => {
    crown(panel);
    back(panel, -0.4);
    sides(panel, 0.15);
    [-0.55, 0, 0.55].forEach((x, i) => panel(`spike${i}`, 1.42, 1.15, x, -0.35, 0.34, 0.7));
  },
  messy: (panel) => {
    crown(panel);
    back(panel, -0.7);
    sides(panel, -0.4, 0.3, 1.2);
    fringe(panel, 0.58, 0.2, 1.4);
    panel('tuft', 1.38, 1.15, 0.35, 0.2, 0.8, 0.9);
  },
  bowl: (panel) => {
    crown(panel);
    back(panel, -0.4);
    sides(panel, -0.15, 0.04, 1.75);
    fringe(panel, 0.48);
  },
  /** To the jaw, with a fringe swept to one side. */
  jaw: (panel) => {
    crown(panel);
    back(panel, -0.9);
    sides(panel, -0.65, 0.35, 1.1);
    fringe(panel, 0.55, -0.28, 1.28);
  },
  bob: (panel) => {
    crown(panel);
    back(panel, -1.1);
    sides(panel, -1.1, 0.3, 1.3);
    fringe(panel, 0.45);
  },
  /** A bob with a clip. */
  clip: (panel, g, look, r, y) => {
    crown(panel);
    back(panel, -1.0);
    sides(panel, -1.0, 0.3, 1.3);
    fringe(panel, 0.48);
    g.add(part('clip', BOX, look.cap, -r * 0.55, y + r * 0.78, -r * 0.99, r * 0.42, r * 0.18, r * 0.1));
  },
  /** Long, down the back. */
  flowing: (panel) => {
    crown(panel);
    back(panel, -2.4);
    sides(panel, -1.35, 0.45, 1.0);
  },
  ponytail: (panel, g, look, r, y) => {
    crown(panel);
    back(panel, -0.55);
    sides(panel, -0.05);
    tail(g, look, r, y);
  },
  pigtails: (panel, g, look, r, y) => {
    crown(panel);
    back(panel, -0.45);
    sides(panel, 0.05);
    fringe(panel, 0.55);
    for (const [side, sx] of [['L', -1], ['R', 1]] as const) {
      g.add(part(`tie${side}`, BOX, look.cap, sx * r * 1.0, y + r * 0.05, r * 0.4, r * 0.24, r * 0.3, r * 0.36));
      g.add(part(`pigtail${side}`, frustum(0.7), look.hair, sx * r * 1.16, y - r * 0.58, r * 0.4, r * 0.48, r * 1.1, r * 0.48));
    }
  },
  bun: (panel, g, look, r, y) => {
    crown(panel);
    back(panel, -0.5);
    sides(panel, 0.0);
    g.add(part('bun', BOX, look.hair, 0, y + r * 0.62, r * 1.22, r * 0.9, r * 0.8, r * 0.6));
  },
  cap: (panel, g, look, r, y) => {
    back(panel, -0.6);
    sides(panel, -0.1);
    g.add(part('cap', BOX, look.cap, 0, y + r * 0.98, 0, r * 1.9, r * 0.55, r * 2));
    g.add(part('capBrim', BOX, look.cap, 0, y + r * 0.76, -r * 1.35, r * 1.5, r * 0.12, r * 0.8));
  },
  beanie: (panel, g, look, r, y) => {
    back(panel, -0.85);
    sides(panel, -0.6, 0.3, 1.15);
    g.add(part('beanie', frustum(0.82), look.cap, 0, y + r * 0.93, 0, r * 1.94, r * 0.74, r * 2.04));
    g.add(part('pom', BOX, WHITE, 0, y + r * 1.4, 0, r * 0.42, r * 0.28, r * 0.42));
  },
  sunhat: (panel, g, look, r, y) => {
    back(panel, -1.0);
    sides(panel, -0.8, 0.35, 1.1);
    g.add(part('sunhat', frustum(0.88), look.cap, 0, y + r * 1.08, 0, r * 1.8, r * 0.52, r * 1.9));
    g.add(part('sunhatBrim', BOX, look.cap, 0, y + r * 0.84, 0, r * 2.8, r * 0.12, r * 2.8));
  },
};

/** The group every model keeps its hair or hat in. */
export function headgear(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'headgear';
  return g;
}

/** Hair or a hat for a box head of size `r` centred at height `y`. */
export function boxHeadgear(look: PersonLook, r: number, y: number): THREE.Group {
  const g = headgear();
  const panel: Panel = (name, top, bottom, x, z, width, depth) => {
    g.add(part(name, BOX, look.hair, x * r, y + ((top + bottom) / 2) * r, z * r, width * r, (top - bottom) * r, depth * r));
  };
  HAIR[look.hairStyle](panel, g, look, r, y);
  return g;
}
