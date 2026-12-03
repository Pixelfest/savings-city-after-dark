import * as THREE from 'three';
import type { Side, Zone } from './damage';
import { personDims, type PersonLook } from './look';
import { BOX, part } from './parts';
import { rigOf } from './walk';

/**
 * Which part of a body a mesh belongs to, and how to take it off. It reads the shared rig (the
 * joint a part hangs from), so it works for every style without any style knowing about damage.
 * Only the `classic` model has no knees, ankles or elbows: its shoes and hands are found by name.
 */
export interface Where {
  zone: Zone;
  side: Side;
}

export const STUMP_COLOR = 0x7c0a0a;

const JOINT_ZONE: Record<string, Zone> = { ankle: 'foot', knee: 'shin', hip: 'thigh', elbow: 'forearm', shoulder: 'upperArm' };
const JOINT = /^(ankle|knee|hip|elbow|shoulder)([LR])$/;
const HEAD_PARTS = new Set(['head', 'neck', 'nose', 'eye', 'eyeWhite', 'ear', 'mouth']);
/** Loose clothing: what is behind it counts, when there is something. */
const CLOTH = new Set(['skirt', 'hem']);

export function zoneOf(mesh: THREE.Object3D): Where {
  const named = /^(hand|shoe)([LR])$/.exec(mesh.name);
  if (named) return { zone: named[1] === 'hand' ? 'hand' : 'foot', side: named[2] as Side };
  for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
    const joint = !(o as THREE.Mesh).isMesh && JOINT.exec(o.name);
    if (joint) return { zone: JOINT_ZONE[joint[1]], side: joint[2] as Side };
    if (o.name === 'headgear' || HEAD_PARTS.has(o.name)) return { zone: 'head', side: 'L' };
  }
  return { zone: 'torso', side: 'L' };
}

export interface ModelHit extends Where {
  distance: number;
  point: THREE.Vector3;
}

const raycaster = new THREE.Raycaster();

/** The first part of a posed model along a ray, or null when it passes by or through a gap. */
export function castModel(model: THREE.Object3D, from: THREE.Vector3, direction: THREE.Vector3, length: number): ModelHit | null {
  raycaster.set(from, direction);
  raycaster.far = length;
  const found = raycaster.intersectObject(model, true);
  if (!found.length) return null;
  const solid = found.find((f) => !CLOTH.has(f.object.name));
  const first = found[0];
  // A leg just behind a skirt is what was hit.
  const use = solid && solid.distance - first.distance < 0.4 ? solid : first;
  return { ...zoneOf(use.object), distance: first.distance, point: first.point.clone() };
}

/** The joint or mesh that carries everything from this zone down; null when it is already gone. */
function carrier(model: THREE.Object3D, { zone, side }: Where): THREE.Object3D | null {
  const find = (...names: string[]) => names.map((n) => model.getObjectByName(n + side)).find((o) => o) ?? null;
  switch (zone) {
    case 'hand':
      return find('hand');
    case 'forearm':
      return find('elbow', 'shoulder');
    case 'upperArm':
      return find('shoulder');
    case 'foot':
      return find('ankle', 'shoe');
    case 'shin':
      return find('knee', 'hip');
    case 'thigh':
      return find('hip');
    default:
      return null;
  }
}

/**
 * The rig holds its joints by name, wherever they hang: hand it spare ones for those that came off,
 * or whatever poses the body would go on moving the limb on the ground.
 */
function unrig(model: THREE.Object3D, piece: THREE.Object3D): void {
  const rig = rigOf(model) as unknown as Record<string, unknown> | undefined;
  if (!rig) return;
  const gone = new Set<unknown>();
  piece.traverse((o) => void gone.add(o));
  for (const [name, joint] of Object.entries(rig)) if (gone.has(joint)) rig[name] = new THREE.Group();
}

export interface Severed {
  /** What came off, no longer part of the model. */
  piece: THREE.Object3D;
  /** Where it was, in the world. */
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Left on the body where it came off. */
  stump: THREE.Mesh;
}

/**
 * Take a limb off a posed model (matrices up to date) and leave a bloody stump. Null for the head
 * and torso, and for what is gone already.
 */
export function sever(model: THREE.Object3D, look: PersonLook, where: Where): Severed | null {
  const piece = carrier(model, where);
  const parent = piece?.parent;
  if (!piece || !parent) return null;
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  piece.matrixWorld.decompose(position, quaternion, new THREE.Vector3());

  const d = personDims(look);
  const arm = where.zone === 'hand' || where.zone === 'forearm' || where.zone === 'upperArm';
  const width = (arm ? d.armW : d.legW) * (where.zone === 'hand' ? 0.55 : 0.75);
  const at = piece.position;
  // A joint is where the limb starts; a hand or shoe mesh starts at its top.
  const top = (piece as THREE.Mesh).isMesh ? Math.min(at.y + piece.scale.y / 2, 0) : at.y;
  const stump = part('stump', BOX, STUMP_COLOR, at.x, top, at.z, width, width * 0.4, width);
  parent.remove(piece);
  unrig(model, piece);
  parent.add(stump);
  stump.updateMatrixWorld(true);
  return { piece, position, quaternion, stump };
}
