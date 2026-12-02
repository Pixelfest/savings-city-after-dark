import * as THREE from 'three';
import type { Pose } from '../core/city';
import { personDims, type PersonLook } from './look';
import { BALL, BOX, addHair, joint, part } from './parts';
import { headgear } from './hair';
import { OTHER_BUILDERS } from './others';
import { STYLE_BUILDERS } from './styles';
import { GAITS, applyPose, type PersonRig } from './walk';
import { WOMAN_BUILDERS } from './women';

/**
 * Person models. `look.style` picks the model: `classic` (below) or one of the jointed ones in
 * styles.ts (men), women.ts and others.ts (neutral adults and children). Every model is built from separate named parts (head, torso, arms, legs…) so they
 * can later come apart, go ragdoll or be hit one by one, and hangs them from the same joints so
 * walk.ts can move any of them.
 */
export { personDims, randomLook, type HairStyle, type PersonLook } from './look';
export { flatMaterial } from './parts';
export { GAITS, WALK_CADENCE, WALK_PHASE, applyPose, applyWalk, rigOf, type PersonRig } from './walk';

/** The first model: boxes, no knees or elbows. */
function classic(look: PersonLook): THREE.Group {
  const d = personDims(look);
  const H = look.height;
  const g = new THREE.Group();
  g.name = 'person';
  g.userData.look = look;
  const body = joint('body', 0, 0);
  g.add(body);
  const female = look.kind === 'female' || look.kind === 'girl';
  const legColor = female ? look.skin : look.pants;

  const legX = d.legW / 2 + 0.012 * H;
  const hips: THREE.Group[] = [];
  const shoulders: THREE.Group[] = [];
  for (const [side, sx] of [['L', -1], ['R', 1]] as const) {
    // Leg and shoe hang from the hip joint, arm and hand from the shoulder joint.
    const hip = joint(`hip${side}`, sx * legX, d.legH);
    hip.add(part(`leg${side}`, BOX, legColor, 0, (d.footH - d.legH) / 2, 0, d.legW, d.legH - d.footH, d.legW * 1.05));
    hip.add(part(`shoe${side}`, BOX, look.shoes, 0, d.footH / 2 - d.legH, -0.02 * H, d.legW * 1.1, d.footH, d.legW * 1.7));
    body.add(hip);
    hips.push(hip);

    const armX = d.torsoW / 2 + d.armW / 2 + 0.004 * H;
    const shoulder = joint(`shoulder${side}`, sx * armX, d.torsoTop - 0.01 * H);
    shoulder.add(part(`arm${side}`, BOX, look.shirt, 0, -d.armL / 2, 0, d.armW, d.armL, d.armW));
    shoulder.add(part(`hand${side}`, BOX, look.skin, 0, -d.armL - d.handL / 2, 0, d.armW * 0.9, d.handL, d.armW * 0.9));
    body.add(shoulder);
    shoulders.push(shoulder);
  }
  const rig: PersonRig = { body, hipL: hips[0], hipR: hips[1], shoulderL: shoulders[0], shoulderR: shoulders[1], thigh: d.legH, shin: 0, gait: GAITS.classic };
  g.userData.rig = rig;

  body.add(part('hips', BOX, look.pants, 0, d.legH, 0, d.hipW, d.hipH, d.torsoD * 0.95));
  if (female) body.add(part('skirt', BOX, look.pants, 0, d.legH - 0.09 * H, 0, d.hipW * 1.12, 0.2 * H, d.torsoD * 1.1));
  body.add(part('torso', BOX, look.shirt, 0, d.legH + d.torsoH / 2, 0, d.torsoW, d.torsoH, d.torsoD));
  body.add(part('neck', BOX, look.skin, 0, d.torsoTop + d.neckH / 2, 0, d.headR * 0.8, d.neckH * 1.4, d.headR * 0.8));
  body.add(part('head', BALL, look.skin, 0, d.headY, 0, d.headR, d.headR * 1.1, d.headR));
  body.add(part('nose', BOX, look.skin, 0, d.headY - d.headR * 0.1, -d.headR * 0.95, d.headR * 0.22, d.headR * 0.3, d.headR * 0.3));
  const hair = headgear();
  addHair(hair, look, d.headR, d.headY);
  body.add(hair);
  return g;
}

const BUILDERS = { ...STYLE_BUILDERS, ...WOMAN_BUILDERS, ...OTHER_BUILDERS };

/** A low-poly person, feet at the origin, facing -z, in the given pose. */
export function buildPerson(look: PersonLook, pose: Pose = 'standing'): THREE.Group {
  const g = look.style === 'classic' ? classic(look) : BUILDERS[look.style](look);
  applyPose(g, pose);
  return g;
}
