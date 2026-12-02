import * as THREE from 'three';
import { FACE_HEAD, faceMaterial } from './face';
import { boxHeadgear, headgear } from './hair';
import { personDims, type PersonDims, type PersonLook } from './look';
import { BALL, BOX, ROUND_BALL, addHair, frustum, joint, lathe, part } from './parts';
import { GAITS, type PersonRig } from './walk';

/**
 * The jointed models. All share one skeleton (hips, knees, ankles, spine, shoulders, elbows); a
 * style only decides which shapes hang from it. Parts stay separate meshes with names, so they can
 * later come apart. Here are the men; the women are in women.ts.
 */
type Side = 'L' | 'R';

/** The shapes of one style, each relative to the joint it hangs from. */
interface Shapes {
  thigh(side: Side, len: number): THREE.Object3D[];
  shin(side: Side, len: number): THREE.Object3D[];
  foot(side: Side): THREE.Object3D[];
  upperArm(side: Side, len: number): THREE.Object3D[];
  forearm(side: Side, len: number): THREE.Object3D[];
  /** Relative to the ground (the `body` group). */
  pelvis(): THREE.Object3D[];
  /** Relative to the spine joint at the top of the legs. */
  torso(): THREE.Object3D[];
  /** Relative to the spine joint; `y` is the centre of the head. */
  head(y: number): THREE.Object3D[];
  /** How far the arms hang away from the body, in radians. */
  armSpread: number;
}

export function skeleton(look: PersonLook, d: PersonDims, shapes: Shapes): THREE.Group {
  const person = new THREE.Group();
  person.name = 'person';
  person.userData.look = look;
  const body = joint('body', 0, 0);
  const spine = joint('spine', 0, d.legH);
  const thighL = (d.legH - d.footH) / 2;
  const shinL = thighL;
  const upperL = d.armL * 0.52;
  const foreL = d.armL - upperL;

  const side = (s: Side, sx: number) => {
    const hip = joint(`hip${s}`, sx * Math.max(d.legW * 0.55, d.hipW * 0.27), d.legH);
    const knee = joint(`knee${s}`, 0, -thighL);
    const ankle = joint(`ankle${s}`, 0, -shinL);
    ankle.add(...shapes.foot(s));
    knee.add(...shapes.shin(s, shinL), ankle);
    hip.add(...shapes.thigh(s, thighL), knee);
    body.add(hip);

    const shoulder = joint(`shoulder${s}`, sx * (d.torsoW / 2 + d.armW * 0.45), d.torsoH - d.armW * 0.6);
    shoulder.rotation.z = sx * shapes.armSpread;
    const elbow = joint(`elbow${s}`, 0, -upperL);
    elbow.add(...shapes.forearm(s, foreL));
    shoulder.add(...shapes.upperArm(s, upperL), elbow);
    spine.add(shoulder);
    return { hip, knee, ankle, shoulder, elbow };
  };
  const l = side('L', -1);
  const r = side('R', 1);

  spine.add(...shapes.torso(), ...shapes.head(d.headY - d.legH));
  body.add(...shapes.pelvis(), spine);
  person.add(body);
  const rig: PersonRig = {
    body,
    spine,
    hipL: l.hip,
    hipR: r.hip,
    kneeL: l.knee,
    kneeR: r.knee,
    ankleL: l.ankle,
    ankleR: r.ankle,
    shoulderL: l.shoulder,
    shoulderR: r.shoulder,
    elbowL: l.elbow,
    elbowR: r.elbow,
    thigh: thighL,
    shin: shinL,
    gait: GAITS[look.style],
  };
  person.userData.rig = rig;
  return person;
}

const EYE = 0x1b1b22;
const BELT = 0x241a14;
const WHITE = 0xf6f6f2;

// --- A: jointed -------------------------------------------------------------------------------
// Angular and close to real proportions: tapered boxes, a chest wider than the waist, short
// sleeves, boots, a box head with a pixel face (face.ts), square hair and no ears.
function jointed(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const r = d.headR;
  return skeleton(look, d, {
    armSpread: 0.07,
    thigh: (s, len) => [part(`leg${s}`, frustum(1.35, 1.25), look.pants, 0, -len / 2, 0, d.legW * 0.85, len * 1.05, d.legW * 0.95)],
    shin: (s, len) => [part(`shin${s}`, frustum(1.35, 1.3), look.pants, 0, -len / 2, 0, d.legW * 0.66, len * 1.04, d.legW * 0.74)],
    foot: (s) => [part(`shoe${s}`, frustum(0.85, 0.7), look.shoes, 0, -d.footH / 2, -d.legW * 0.4, d.legW * 1.02, d.footH, d.legW * 1.8)],
    upperArm: (s, len) => [part(`arm${s}`, frustum(1.25), look.shirt, 0, -len / 2, 0, d.armW * 0.92, len * 1.06, d.armW * 0.92)],
    forearm: (s, len) => [
      part(`forearm${s}`, frustum(1.3), look.skin, 0, -len / 2, 0, d.armW * 0.62, len * 1.02, d.armW * 0.66),
      part(`hand${s}`, frustum(0.8), look.skin, 0, -len - d.handL / 2, 0, d.armW * 0.62, d.handL, d.armW * 0.95),
    ],
    pelvis: () => [part('hips', frustum(1.04), look.pants, 0, d.legH, 0, d.hipW, d.hipH * 1.3, d.torsoD * 0.9)],
    torso: () => [
      part('belt', BOX, BELT, 0, d.hipH * 0.75, 0, d.hipW * 1.05, d.hipH * 0.35, d.torsoD * 0.94),
      part('waist', frustum(1.08, 1.04), look.shirt, 0, d.torsoH * 0.28, 0, d.hipW * 0.98, d.torsoH * 0.46, d.torsoD * 0.88),
      part('torso', frustum(1.22, 0.92), look.shirt, 0, d.torsoH * 0.74, 0, d.torsoW * 0.82, d.torsoH * 0.52, d.torsoD * 1.08),
    ],
    head: (y) => {
      const g = new THREE.Group();
      const head = part('head', FACE_HEAD, look.skin, 0, y - r * 0.05, 0, r * 1.7, r * 1.9, r * 1.8);
      head.material = faceMaterial('man', look.skin);
      g.add(part('neck', BOX, look.skin, 0, d.torsoH + d.neckH / 2, 0, r * 0.85, d.neckH * 1.6, r * 0.85), head);
      g.add(boxHeadgear(look, r, y));
      return [g];
    },
  });
}

// --- B: soft ----------------------------------------------------------------------------------
// Rounded low-poly: turned six-sided limbs, ball shoulders, a smooth chest and round shoes.
const LIMB = lathe([[0, -0.5], [0.34, -0.47], [0.4, -0.3], [0.5, 0.28], [0.4, 0.46], [0, 0.5]], 6);
const CHEST = lathe([[0, -0.5], [0.41, -0.47], [0.37, -0.18], [0.47, 0.14], [0.5, 0.32], [0.38, 0.46], [0.16, 0.5], [0, 0.5]], 8);
const SEAT = lathe([[0, -0.5], [0.36, -0.42], [0.5, 0], [0.45, 0.5], [0, 0.5]], 8);

function soft(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const r = d.headR;
  return skeleton(look, d, {
    armSpread: 0.1,
    thigh: (s, len) => [part(`leg${s}`, LIMB, look.pants, 0, -len / 2, 0, d.legW * 1.1, len * 1.14, d.legW * 1.1)],
    shin: (s, len) => [part(`shin${s}`, LIMB, look.pants, 0, -len / 2, 0, d.legW * 0.88, len * 1.14, d.legW * 0.88)],
    foot: (s) => [part(`shoe${s}`, ROUND_BALL, look.shoes, 0, -d.footH / 2, -d.legW * 0.3, d.legW * 0.58, d.footH / 2, d.legW * 0.95)],
    upperArm: (s, len) => [
      part(`shoulderBall${s}`, ROUND_BALL, look.shirt, 0, 0, 0, d.armW * 0.66, d.armW * 0.66, d.armW * 0.66),
      part(`arm${s}`, LIMB, look.shirt, 0, -len / 2, 0, d.armW * 1.02, len * 1.12, d.armW * 1.02),
    ],
    forearm: (s, len) => [
      part(`forearm${s}`, LIMB, look.shirt, 0, -len / 2, 0, d.armW * 0.86, len * 1.14, d.armW * 0.86),
      part(`hand${s}`, BALL, look.skin, 0, -len - d.handL * 0.45, 0, d.armW * 0.45, d.handL * 0.58, d.armW * 0.55),
    ],
    pelvis: () => [part('hips', SEAT, look.pants, 0, d.legH, 0, d.hipW * 1.1, d.hipH * 1.7, d.torsoD)],
    torso: () => [part('torso', CHEST, look.shirt, 0, d.torsoH / 2 + d.hipH * 0.2, 0, d.torsoW * 1.04, d.torsoH * 1.02, d.torsoD * 1.04)],
    head: (y) => {
      const g = new THREE.Group();
      g.add(
        part('neck', LIMB, look.skin, 0, d.torsoH + d.neckH / 2, 0, r * 0.9, d.neckH * 2, r * 0.9),
        part('head', ROUND_BALL, look.skin, 0, y, 0, r, r * 1.1, r),
        part('nose', BALL, look.skin, 0, y - r * 0.12, -r * 0.98, r * 0.15, r * 0.18, r * 0.18),
      );
      for (const sx of [-1, 1])
        g.add(
          part('eye', BALL, EYE, sx * r * 0.34, y + r * 0.12, -r * 0.93, r * 0.1, r * 0.13, r * 0.08),
          part('ear', BALL, look.skin, sx * r * 0.98, y, 0, r * 0.12, r * 0.22, r * 0.17),
        );
      {
        const hair = headgear();
        addHair(hair, look, r, y, ROUND_BALL);
        g.add(hair);
      }
      return [g];
    },
  });
}

// --- C: cartoon -------------------------------------------------------------------------------
// A stylised silhouette: big head with big eyes, pear-shaped body, stick limbs, big hands and
// feet. Reads well from far away.
const STICK = new THREE.CylinderGeometry(0.5, 0.5, 1, 5);

function cartoon(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const r = d.headR;
  return skeleton(look, d, {
    armSpread: 0.22,
    thigh: (s, len) => [part(`leg${s}`, STICK, look.pants, 0, -len / 2, 0, d.legW, len * 1.08, d.legW)],
    shin: (s, len) => [part(`shin${s}`, STICK, look.pants, 0, -len / 2, 0, d.legW * 0.9, len * 1.08, d.legW * 0.9)],
    foot: (s) => [part(`shoe${s}`, ROUND_BALL, look.shoes, 0, -d.footH / 2, -d.legW * 0.9, d.legW * 1.05, d.footH / 2, d.legW * 1.9)],
    upperArm: (s, len) => [part(`arm${s}`, STICK, look.shirt, 0, -len / 2, 0, d.armW, len * 1.08, d.armW)],
    forearm: (s, len) => [
      part(`forearm${s}`, STICK, look.skin, 0, -len / 2, 0, d.armW * 0.78, len * 1.05, d.armW * 0.78),
      part(`hand${s}`, ROUND_BALL, look.skin, 0, -len - d.handL * 0.5, 0, d.armW * 0.9, d.handL * 0.65, d.armW),
    ],
    pelvis: () => [part('hips', ROUND_BALL, look.pants, 0, d.legH + d.hipH * 0.25, 0, d.hipW * 0.55, d.hipH * 0.9, d.torsoD * 0.52)],
    torso: () => [part('torso', frustum(0.68, 0.72), look.shirt, 0, d.torsoH * 0.54, 0, d.torsoW * 1.18, d.torsoH * 0.94, d.torsoD * 1.05)],
    head: (y) => {
      const g = new THREE.Group();
      g.add(
        part('neck', STICK, look.skin, 0, d.torsoH + d.neckH / 2, 0, r * 0.45, d.neckH * 1.8, r * 0.45),
        part('head', ROUND_BALL, look.skin, 0, y, 0, r * 1.02, r * 1.08, r * 0.98),
        part('nose', ROUND_BALL, look.skin, 0, y - r * 0.16, -r * 1.02, r * 0.2, r * 0.18, r * 0.22),
        part('mouth', BOX, EYE, 0, y - r * 0.5, -r * 0.86, r * 0.5, r * 0.07, r * 0.12),
      );
      for (const sx of [-1, 1])
        g.add(
          part('eyeWhite', BALL, WHITE, sx * r * 0.34, y + r * 0.18, -r * 0.88, r * 0.24, r * 0.3, r * 0.14),
          part('eye', BALL, EYE, sx * r * 0.32, y + r * 0.16, -r * 1.02, r * 0.1, r * 0.13, r * 0.07),
          part('ear', BALL, look.skin, sx * r * 1.02, y - r * 0.05, 0, r * 0.16, r * 0.26, r * 0.2),
        );
      {
        const hair = headgear();
        addHair(hair, look, r, y, ROUND_BALL);
        g.add(hair);
      }
      return [g];
    },
  });
}

export const STYLE_BUILDERS = { jointed, soft, cartoon };
