import type * as THREE from 'three';
import type { FaceName } from './face';
import { personDims, type PersonDims, type PersonLook } from './look';
import { BOX, frustum, part } from './parts';
import { skeleton } from './styles';
import { forearm, head } from './women';

/**
 * Options for the neutral adult, the boy, the girl and the neutral child, three each, on man A's
 * skeleton with a box head and a pixel face. An option is an outfit: clothes and face. Proportions
 * are in look.ts; hair and hats are a separate option (hair.ts).
 */

interface Outfit {
  face: FaceName;
  /** Short sleeves show the forearms. */
  sleeves: 'short' | 'long';
  /** `bare` is for under a skirt. */
  legs: 'trousers' | 'shorts' | 'bare';
  /** How much wider the chest is than the waist: man A 1.22. */
  chest: number;
  socks?: boolean;
  /** A hanging hem below the waist, as a fraction of the height, flared by `flare`. */
  hem?: { length: number; flare: number };
  /** Extra pieces on the upper body (relative to the spine joint). */
  extras?(look: PersonLook, d: PersonDims): THREE.Object3D[];
}

const WHITE = 0xf2f2ee;
const BELT = 0x241a14;

function outfit(o: Outfit) {
  return (look: PersonLook): THREE.Group => {
    const d = personDims(look);
    const H = look.height;
    const bare = o.legs !== 'trousers';
    return skeleton(look, d, {
      armSpread: o.hem ? 0.12 : 0.08,
      thigh: (s, len) => {
        if (o.legs === 'shorts')
          return [
            part(`leg${s}`, frustum(1.2, 1.15), look.pants, 0, -len * 0.34, 0, d.legW * 0.92, len * 0.78, d.legW * 1.0),
            part(`knee${s}Skin`, frustum(1.15), look.skin, 0, -len * 0.84, 0, d.legW * 0.66, len * 0.36, d.legW * 0.72),
          ];
        return [part(`leg${s}`, frustum(1.35, 1.25), bare ? look.skin : look.pants, 0, -len / 2, 0, d.legW * (bare ? 0.78 : 0.85), len * 1.05, d.legW * (bare ? 0.86 : 0.95))];
      },
      shin: (s, len) => {
        const color = bare ? look.skin : look.pants;
        const w = bare ? 0.58 : 0.68;
        const shin = [part(`shin${s}`, frustum(1.35, 1.3), color, 0, -len / 2, 0, d.legW * w, len * 1.04, d.legW * (w + 0.08))];
        if (o.socks) shin.push(part(`sock${s}`, frustum(1.12), WHITE, 0, -len * 0.72, 0, d.legW * (w + 0.06), len * 0.56, d.legW * (w + 0.14)));
        return shin;
      },
      foot: (s) => [part(`shoe${s}`, frustum(0.85, 0.7), look.shoes, 0, -d.footH / 2, -d.legW * 0.38, d.legW * 0.98, d.footH, d.legW * 1.7)],
      upperArm: (s, len) => [part(`arm${s}`, frustum(1.22), look.shirt, 0, -len / 2, 0, d.armW * 0.92, len * 1.06, d.armW * 0.92)],
      forearm: (s, len) => {
        const arm = forearm(look, d, s, len);
        if (o.sleeves === 'long') arm.push(part(`cuff${s}`, frustum(1.2), look.shirt, 0, -len * 0.45, 0, d.armW * 0.74, len * 0.92, d.armW * 0.78));
        return arm;
      },
      pelvis: () => {
        const color = o.legs === 'bare' ? look.shirt : look.pants;
        const pieces = [part('hips', frustum(1.02), color, 0, d.legH, 0, d.hipW * 0.98, d.hipH * 1.2, d.torsoD * 0.9)];
        if (o.hem) {
          const length = H * o.hem.length;
          const narrow = 1 / o.hem.flare;
          pieces.push(part('hem', frustum(narrow), look.shirt, 0, d.legH + d.hipH * 0.65 - length / 2, 0, d.hipW * 1.12 * o.hem.flare, length, d.torsoD * 1.05 * o.hem.flare));
        }
        return pieces;
      },
      torso: () => [
        part('waist', frustum(1.04), look.shirt, 0, d.torsoH * 0.28, 0, d.hipW * 0.96, d.torsoH * 0.5, d.torsoD * 0.9),
        part('torso', frustum(o.chest, 0.92), look.shirt, 0, d.torsoH * 0.74, 0, (d.torsoW * 1.0) / o.chest, d.torsoH * 0.52, d.torsoD * 1.04),
        ...(o.extras?.(look, d) ?? []),
      ],
      head: (y) => head(look, d, y, o.face),
    });
  };
}

// --- Extra pieces -----------------------------------------------------------------------------

/** A flat piece on the front of the upper body; height and width in metres. */
const front = (name: string, color: number, d: PersonDims, x: number, y: number, width: number, height: number, depth = 0.5) =>
  part(name, BOX, color, x, y, -d.torsoD * depth, width, height, d.torsoD * 0.08);

const hood = (look: PersonLook, d: PersonDims) => [
  part('hood', frustum(0.8), look.shirt, 0, d.torsoH * 0.93, d.torsoD * 0.56, d.torsoW * 0.62, d.torsoH * 0.26, d.torsoD * 0.42),
  front('pocket', look.shirt, d, 0, d.torsoH * 0.24, d.hipW * 0.66, d.torsoH * 0.22, 0.47),
];

const openJacket = (_: PersonLook, d: PersonDims) => [
  front('shirtFront', WHITE, d, 0, d.torsoH * 0.74, d.torsoW * 0.24, d.torsoH * 0.5, 0.52),
  front('shirtWaist', WHITE, d, 0, d.torsoH * 0.28, d.torsoW * 0.18, d.torsoH * 0.46, 0.45),
];

const belt = (_: PersonLook, d: PersonDims) => [part('belt', BOX, BELT, 0, d.torsoH * 0.12, 0, d.hipW * 1.18, d.torsoH * 0.09, d.torsoD * 1.0)];

const stripe = (_: PersonLook, d: PersonDims) => [part('stripe', BOX, WHITE, 0, d.torsoH * 0.66, 0, d.torsoW * 0.94, d.torsoH * 0.13, d.torsoD * 1.07)];

const bib = (look: PersonLook, d: PersonDims) => [
  front('bib', look.pants, d, 0, d.torsoH * 0.38, d.torsoW * 0.52, d.torsoH * 0.56, 0.49),
  front('strapL', look.pants, d, -d.torsoW * 0.2, d.torsoH * 0.82, d.torsoW * 0.1, d.torsoH * 0.36, 0.52),
  front('strapR', look.pants, d, d.torsoW * 0.2, d.torsoH * 0.82, d.torsoW * 0.1, d.torsoH * 0.36, 0.52),
];

export const OTHER_BUILDERS = {
  // Neutral adult
  hoodie: outfit({ face: 'calm', sleeves: 'long', legs: 'trousers', chest: 1.08, hem: { length: 0.07, flare: 1.0 }, extras: hood }),
  tunic: outfit({ face: 'open', sleeves: 'long', legs: 'trousers', chest: 1.04, hem: { length: 0.15, flare: 1.18 }, extras: belt }),
  jacket: outfit({ face: 'calm', sleeves: 'long', legs: 'trousers', chest: 1.14, extras: openJacket }),
  // Boy
  'boy-shorts': outfit({ face: 'freckles', sleeves: 'short', legs: 'shorts', chest: 1.06 }),
  'boy-cap': outfit({ face: 'kid', sleeves: 'long', legs: 'trousers', chest: 1.08, extras: openJacket }),
  'boy-sport': outfit({ face: 'kid', sleeves: 'short', legs: 'shorts', chest: 1.1, socks: true, extras: stripe }),
  // Girl
  'girl-dress': outfit({ face: 'girl', sleeves: 'short', legs: 'bare', chest: 1.04, hem: { length: 0.19, flare: 1.4 } }),
  'girl-ponytail': outfit({ face: 'cheeks', sleeves: 'short', legs: 'trousers', chest: 1.05 }),
  'girl-dungarees': outfit({ face: 'girl', sleeves: 'short', legs: 'shorts', chest: 1.05, socks: true, extras: bib }),
  // Neutral child
  'kid-bowl': outfit({ face: 'kid', sleeves: 'short', legs: 'trousers', chest: 1.04 }),
  'kid-hoodie': outfit({ face: 'cheeks', sleeves: 'long', legs: 'shorts', chest: 1.06, hem: { length: 0.07, flare: 1.0 }, extras: hood }),
  'kid-beanie': outfit({ face: 'freckles', sleeves: 'long', legs: 'trousers', chest: 1.04, extras: bib }),
};
