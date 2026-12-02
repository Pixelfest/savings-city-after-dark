import * as THREE from 'three';
import { FACE_HEAD, faceMaterial, type FaceName } from './face';
import { boxHeadgear } from './hair';
import { personDims, type PersonDims, type PersonLook } from './look';
import { BOX, frustum, part } from './parts';
import { skeleton } from './styles';

/**
 * The woman is `casual`, the chosen option; `dress` and `sporty` are alternatives. All three are
 * built like man A (styles.ts): same skeleton, tapered boxes, a box
 * head with a pixel face and square hair. Each has its own body, clothes and face; hair and hats
 * are a separate option (hair.ts).
 */

/** Neck and head with the option's face, and whatever hair or hat the look has. */
export function head(look: PersonLook, d: PersonDims, y: number, face: FaceName): THREE.Object3D[] {
  const r = d.headR;
  const g = new THREE.Group();
  const box = part('head', FACE_HEAD, look.skin, 0, y - r * 0.05, 0, r * 1.7, r * 1.9, r * 1.8);
  box.material = faceMaterial(face, look.skin);
  g.add(part('neck', BOX, look.skin, 0, d.torsoH + d.neckH / 2, 0, r * 0.7, d.neckH * 1.6, r * 0.7), box, boxHeadgear(look, r, y));
  return [g];
}

/** Narrow waist, wider chest; no modeled bust. */
function top(look: PersonLook, d: PersonDims): THREE.Object3D[] {
  return [
    part('waist', frustum(1.06), look.shirt, 0, d.torsoH * 0.29, 0, d.hipW * 0.72, d.torsoH * 0.46, d.torsoD * 0.84),
    part('torso', frustum(1.2, 0.94), look.shirt, 0, d.torsoH * 0.75, 0, d.torsoW * 0.78, d.torsoH * 0.5, d.torsoD),
  ];
}

const hips = (color: number, d: PersonDims) => part('hips', frustum(0.9, 0.95), color, 0, d.legH, 0, d.hipW * 0.94, d.hipH * 1.05, d.torsoD * 0.92);

export const forearm = (look: PersonLook, d: PersonDims, s: 'L' | 'R', len: number) => [
  part(`forearm${s}`, frustum(1.3), look.skin, 0, -len / 2, 0, d.armW * 0.64, len * 1.02, d.armW * 0.68),
  part(`hand${s}`, frustum(0.8), look.skin, 0, -len - d.handL * 0.45, 0, d.armW * 0.58, d.handL * 0.9, d.armW * 0.9),
];

// --- 1: casual --------------------------------------------------------------------------------
// Trousers and a short-sleeved top; lashes, cheeks and lipstick.
function casual(look: PersonLook): THREE.Group {
  const d = personDims(look);
  return skeleton(look, d, {
    armSpread: 0.08,
    thigh: (s, len) => [part(`leg${s}`, frustum(1.45, 1.35), look.pants, 0, -len / 2, 0, d.legW * 0.8, len * 1.05, d.legW * 0.9)],
    shin: (s, len) => [part(`shin${s}`, frustum(1.32, 1.28), look.pants, 0, -len / 2, 0, d.legW * 0.6, len * 1.04, d.legW * 0.68)],
    foot: (s) => [part(`shoe${s}`, frustum(0.82, 0.68), look.shoes, 0, -d.footH / 2, -d.legW * 0.34, d.legW * 0.9, d.footH, d.legW * 1.6)],
    upperArm: (s, len) => [part(`arm${s}`, frustum(1.22), look.shirt, 0, -len / 2, 0, d.armW * 0.92, len * 1.06, d.armW * 0.92)],
    forearm: (s, len) => forearm(look, d, s, len),
    pelvis: () => [hips(look.pants, d)],
    torso: () => top(look, d),
    head: (y) => head(look, d, y, 'casual'),
  });
}

// --- 2: dress ---------------------------------------------------------------------------------
// A sleeveless top and a short flared skirt (a long one would be pierced by the legs), bare legs,
// flat shoes; bigger eyes with an iris, red lips.
function dress(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const H = look.height;
  const skirtH = H * 0.2;
  return skeleton(look, d, {
    armSpread: 0.12,
    thigh: (s, len) => [part(`leg${s}`, frustum(1.45, 1.35), look.skin, 0, -len / 2, 0, d.legW * 0.78, len * 1.05, d.legW * 0.86)],
    shin: (s, len) => [part(`shin${s}`, frustum(1.45, 1.35), look.skin, 0, -len / 2, 0, d.legW * 0.52, len * 1.04, d.legW * 0.6)],
    foot: (s) => [part(`shoe${s}`, frustum(0.8, 0.6), look.shoes, 0, -d.footH * 0.65, -d.legW * 0.3, d.legW * 0.85, d.footH * 0.7, d.legW * 1.6)],
    upperArm: (s, len) => [
      part(`sleeve${s}`, frustum(0.8), look.shirt, 0, -len * 0.1, 0, d.armW * 1.25, len * 0.28, d.armW * 1.25),
      part(`arm${s}`, frustum(1.25), look.skin, 0, -len / 2, 0, d.armW * 0.82, len * 1.06, d.armW * 0.84),
    ],
    forearm: (s, len) => forearm(look, d, s, len),
    // Flared: wider at the hem so the thighs stay inside it while walking.
    pelvis: () => [
      hips(look.shirt, d),
      part('skirt', frustum(0.62, 0.62), look.shirt, 0, d.legH + d.hipH * 0.6 - skirtH / 2, 0, d.hipW * 1.45, skirtH, d.torsoD * 1.7),
    ],
    torso: () => top(look, d),
    head: (y) => head(look, d, y, 'dress'),
  });
}

// --- 3: sporty --------------------------------------------------------------------------------
// Leggings and a tank top, longer legs; a simple face with rosy cheeks.
function sporty(look: PersonLook): THREE.Group {
  const d = personDims(look);
  return skeleton(look, d, {
    armSpread: 0.09,
    thigh: (s, len) => [part(`leg${s}`, frustum(1.55, 1.45), look.pants, 0, -len / 2, 0, d.legW * 0.74, len * 1.05, d.legW * 0.82)],
    shin: (s, len) => [part(`shin${s}`, frustum(1.5, 1.4), look.pants, 0, -len / 2, 0, d.legW * 0.5, len * 1.04, d.legW * 0.58)],
    foot: (s) => [part(`shoe${s}`, frustum(0.8, 0.65), look.shoes, 0, -d.footH / 2, -d.legW * 0.38, d.legW * 0.95, d.footH, d.legW * 1.75)],
    upperArm: (s, len) => [part(`arm${s}`, frustum(1.3), look.skin, 0, -len / 2, 0, d.armW * 0.8, len * 1.06, d.armW * 0.82)],
    forearm: (s, len) => forearm(look, d, s, len),
    pelvis: () => [hips(look.pants, d)],
    torso: () => top(look, d),
    head: (y) => head(look, d, y, 'sporty'),
  });
}

export const WOMAN_BUILDERS = { casual, dress, sporty };
