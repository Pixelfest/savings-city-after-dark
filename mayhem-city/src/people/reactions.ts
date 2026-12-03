import type * as THREE from 'three';
import { ARM_ZONES, type Health, type Side } from './damage';
import { personDims, type PersonLook } from './look';
import { rigOf, type PersonRig } from './walk';

/**
 * The poses of someone who has been hit: running in panic, crawling, lying dead. Like walk.ts they
 * only turn the rig's joints, so they fit every model. A pose sets every joint, and `blend` moves
 * from whatever the model was doing into it.
 */
const JOINTS = ['spine', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR'] as const;
type JointName = (typeof JOINTS)[number];

export type Posture = Partial<Record<JointName, [number, number, number]>> & {
  /** Tips the whole body over: -90° lies face down, +90° on the back. */
  tip: number;
  /** Where the body's origin (between the feet) goes, from where the person is. */
  y: number;
  z: number;
};

const FLAT = Math.PI / 2;

export function capture(model: THREE.Object3D): Posture {
  const rig = rigOf(model)!;
  const pose: Posture = { tip: rig.body.rotation.x, y: rig.body.position.y, z: rig.body.position.z };
  for (const name of JOINTS) {
    const j = rig[name];
    if (j) pose[name] = [j.rotation.x, j.rotation.y, j.rotation.z];
  }
  return pose;
}

/** Set the model `t` (0…1) of the way from `from` to `to`. */
export function blend(model: THREE.Object3D, from: Posture, to: Posture, t: number): void {
  const rig: PersonRig = rigOf(model)!;
  const mix = (a: number, b: number) => a + (b - a) * t;
  rig.body.rotation.x = mix(from.tip, to.tip);
  rig.body.position.y = mix(from.y, to.y);
  rig.body.position.z = mix(from.z, to.z);
  for (const name of JOINTS) {
    const j = rig[name];
    if (!j) continue;
    const a = from[name] ?? [0, 0, 0];
    const b = to[name] ?? [0, 0, 0];
    j.rotation.set(mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2]));
  }
}

const hasLostArm = (health: Health, side: Side) => health.lost.some((l) => l.side === side && ARM_ZONES.includes(l.zone));

/** Hit but still standing: doubled over, for a moment. */
export function flinching(): Posture {
  return {
    tip: 0,
    y: -0.06,
    z: 0,
    spine: [-0.45, 0, 0],
    hipL: [0.35, 0, 0],
    hipR: [0.1, 0, 0],
    kneeL: [-0.6, 0, 0],
    kneeR: [-0.4, 0, 0],
    shoulderL: [0.7, 0, 0.35],
    shoulderR: [0.7, 0, -0.35],
    elbowL: [1.4, 0, 0],
    elbowR: [1.4, 0, 0],
  };
}

/**
 * Running for it, arms in the air. With a bullet in the body, one hand (one that is still there)
 * is pressed against it.
 */
export function running(phase: number, health: Health): Posture {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const pose: Posture = { tip: 0, y: -0.05 + 0.05 * Math.abs(c), z: 0, spine: [-0.22, 0.12 * s, 0] };
  const clutch: Side | null = health.torsoHits ? (hasLostArm(health, 'R') ? 'L' : 'R') : null;
  for (const [side, dir, sx] of [['L', 1, -1], ['R', -1, 1]] as const) {
    pose[`hip${side}`] = [0.85 * dir * s, 0, 0];
    pose[`knee${side}`] = [-0.15 - 1.4 * Math.max(0, dir * c) ** 2, 0, 0];
    if (clutch === side) {
      pose[`shoulder${side}`] = [0.55, 0, -sx * 0.25];
      pose[`elbow${side}`] = [2.0, 0, 0];
    } else {
      // Waving wildly, each at its own pace.
      const wave = Math.sin(phase * 1.5 + dir);
      pose[`shoulder${side}`] = [2.3 + 0.55 * wave, 0, sx * (0.45 + 0.25 * Math.sin(phase * 2 + sx))];
      pose[`elbow${side}`] = [0.7 + 0.5 * Math.sin(phase * 2.5 + dir), 0, 0];
    }
  }
  return pose;
}

/** Face down, dragging yourself along with your arms; the legs barely help. */
export function crawling(look: PersonLook, phase: number): Posture {
  const d = personDims(look);
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const pose: Posture = { tip: -FLAT, y: d.torsoD * 0.6, z: d.legH, spine: [0.22, 0.18 * s, 0] };
  for (const [side, dir, sx] of [['L', 1, -1], ['R', -1, 1]] as const) {
    pose[`shoulder${side}`] = [2.45 + 0.45 * dir * s, 0, sx * 0.35];
    pose[`elbow${side}`] = [0.35 + 0.9 * Math.max(0, -dir * c), 0, 0];
    pose[`hip${side}`] = [0, 0, sx * (0.12 + 0.16 * Math.max(0, dir * s))];
    pose[`knee${side}`] = [-0.45 * Math.max(0, dir * s), 0, 0];
  }
  return pose;
}

/** Lying still, on the back or face down. */
export function lyingDead(look: PersonLook, onBack: boolean): Posture {
  const d = personDims(look);
  const turn = onBack ? 1 : -1;
  return {
    tip: turn * FLAT,
    y: d.torsoD * 0.55,
    z: -turn * d.legH,
    spine: [0, 0, 0.06],
    hipL: [0, 0, -0.2],
    hipR: [0, 0, 0.1],
    kneeL: [onBack ? -0.08 : 0, 0, 0],
    kneeR: [0, 0, 0],
    shoulderL: [onBack ? 0 : 2.5, 0, onBack ? -1.15 : -0.5],
    shoulderR: [0, 0, onBack ? 0.7 : 0.25],
    elbowL: [onBack ? 0.25 : 0.6, 0, 0],
    elbowR: [0.1, 0, 0],
  };
}
