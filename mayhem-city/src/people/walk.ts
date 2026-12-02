import type * as THREE from 'three';
import type { PersonStyle, Pose } from '../core/city';

/**
 * Poses and the walk cycle. Every model style builds the same rig (named joints), so one
 * animation drives all of them. Phase is in radians: 2π is one stride cycle (two steps).
 */
export interface PersonRig {
  /** Holds everything; moves up and down while walking. The person's own position never does. */
  body: THREE.Group;
  /** Upper body: leans, twists and sways. */
  spine?: THREE.Group;
  hipL: THREE.Group;
  hipR: THREE.Group;
  kneeL?: THREE.Group;
  kneeR?: THREE.Group;
  ankleL?: THREE.Group;
  ankleR?: THREE.Group;
  shoulderL: THREE.Group;
  shoulderR: THREE.Group;
  elbowL?: THREE.Group;
  elbowR?: THREE.Group;
  /** Hip to knee and knee to ankle, in metres (a leg without a knee: all in `thigh`). */
  thigh: number;
  shin: number;
  gait: Gait;
}

/** How a style walks; angles in radians. */
export interface Gait {
  hip: number;
  knee: number;
  arm: number;
  elbow: number;
  twist: number;
  sway: number;
  lean: number;
}

/** Between the man's and the woman's walk. */
const NEUTRAL_GAIT: Gait = { hip: 0.44, knee: 1.0, arm: 0.4, elbow: 0.35, twist: 0.09, sway: 0.025, lean: 0.04 };
/** Bouncier, with arms swinging more. */
const KID_GAIT: Gait = { hip: 0.48, knee: 1.05, arm: 0.52, elbow: 0.5, twist: 0.11, sway: 0.035, lean: 0.05 };
/** Shorter steps, so the legs stay inside a skirt or a long top. */
const SKIRT_GAIT: Gait = { hip: 0.35, knee: 0.85, arm: 0.34, elbow: 0.3, twist: 0.08, sway: 0.035, lean: 0.02 };

export const GAITS: Record<PersonStyle, Gait> = {
  classic: { hip: 0.5, knee: 0, arm: 0.4, elbow: 0, twist: 0, sway: 0, lean: 0 },
  jointed: { hip: 0.45, knee: 1.0, arm: 0.42, elbow: 0.35, twist: 0.09, sway: 0.015, lean: 0.05 },
  soft: { hip: 0.42, knee: 0.85, arm: 0.36, elbow: 0.3, twist: 0.07, sway: 0.035, lean: 0.03 },
  cartoon: { hip: 0.62, knee: 1.35, arm: 0.75, elbow: 0.7, twist: 0.16, sway: 0.08, lean: 0.1 },
  casual: { hip: 0.42, knee: 0.95, arm: 0.36, elbow: 0.3, twist: 0.1, sway: 0.04, lean: 0.03 },
  // Shorter steps, so the legs stay inside the skirt.
  dress: { hip: 0.35, knee: 0.85, arm: 0.3, elbow: 0.3, twist: 0.08, sway: 0.045, lean: 0.02 },
  sporty: { hip: 0.46, knee: 1.05, arm: 0.45, elbow: 0.75, twist: 0.09, sway: 0.025, lean: 0.06 },
  hoodie: NEUTRAL_GAIT,
  tunic: SKIRT_GAIT,
  jacket: NEUTRAL_GAIT,
  'boy-shorts': KID_GAIT,
  'boy-cap': KID_GAIT,
  'boy-sport': KID_GAIT,
  'girl-dress': SKIRT_GAIT,
  'girl-ponytail': KID_GAIT,
  'girl-dungarees': KID_GAIT,
  'kid-bowl': KID_GAIT,
  'kid-hoodie': KID_GAIT,
  'kid-beanie': KID_GAIT,
};

/** Stride cycles per second at walking pace (1.8 steps a second). */
export const WALK_CADENCE = 0.9;
/** The phase a walking person is built at. */
export const WALK_PHASE = 0.9;

export const rigOf = (model: THREE.Object3D): PersonRig | undefined => model.userData.rig as PersonRig | undefined;

/**
 * Put the joints at this point of the stride. `amount` scales the whole movement: 0 stands still,
 * 1 is a normal walk. The leg swinging forward bends its knee; each arm swings against the leg on
 * its side; the body drops just enough to keep the lower foot on the ground.
 */
export function applyWalk(model: THREE.Object3D, phase: number, amount = 1): void {
  const rig = rigOf(model);
  if (!rig) return;
  const g = rig.gait;
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  let reach = 0;
  for (const [dir, hip, knee, ankle, shoulder, elbow] of [
    [1, rig.hipL, rig.kneeL, rig.ankleL, rig.shoulderL, rig.elbowL],
    [-1, rig.hipR, rig.kneeR, rig.ankleR, rig.shoulderR, rig.elbowR],
  ] as const) {
    const h = amount * g.hip * dir * s;
    // Swinging forward (cos > 0 for the left leg) is when the knee bends.
    const k = knee ? -amount * (0.06 + g.knee * Math.max(0, dir * c) ** 2) : 0;
    hip.rotation.x = h;
    if (knee) knee.rotation.x = k;
    if (ankle) ankle.rotation.x = -(h + k);
    shoulder.rotation.x = -amount * g.arm * dir * s;
    if (elbow) elbow.rotation.x = amount * (0.15 + g.elbow * Math.max(0, -dir * s));
    reach = Math.max(reach, rig.thigh * Math.cos(h) + rig.shin * Math.cos(h + k));
  }
  rig.body.position.y = reach - (rig.thigh + rig.shin);
  rig.spine?.rotation.set(-amount * g.lean, amount * g.twist * s, amount * g.sway * c);
}

/** Standing: all joints straight. Walking: the stride at `phase`. */
export function applyPose(model: THREE.Object3D, pose: Pose, phase = WALK_PHASE): void {
  applyWalk(model, pose === 'walking' ? phase : 0, pose === 'walking' ? 1 : 0);
  model.userData.pose = pose;
}
