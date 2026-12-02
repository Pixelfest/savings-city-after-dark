import * as THREE from 'three';
import { BOX, flatMaterial, frustum, joint, part } from '../people/parts';

/**
 * A low-poly Beretta 92F, to scale (217 mm long, 137 mm high), with the hands holding it. The
 * origin is the muzzle and the gun points to -z. What gives it away: the slide that is open on
 * top with the barrel showing, the squared trigger guard and the exposed hammer.
 */
export interface PistolModel {
  root: THREE.Group;
  /** Moves back on a shot, and stays back while an empty gun is reloaded. */
  slide: THREE.Group;
  hammer: THREE.Group;
  magazine: THREE.Group;
  /** The supporting hand; it fetches the new magazine. */
  leftHand: THREE.Group;
  /** The muzzle flash, hidden except just after a shot. */
  flash: THREE.Group;
}

const STEEL = 0x2b2d31;
const FRAME = 0x1d1f22;
const GRIP = 0x141516;
const BARREL = 0x55585e;
const SIGHT = 0xe8e8e0;
/** How far the grip leans back from upright, in radians. */
const GRIP_LEAN = 0.24;

export function buildPistol(skin: number, sleeve: number): PistolModel {
  const root = new THREE.Group();
  root.name = 'beretta92f';
  const add = (parent: THREE.Object3D, name: string, color: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0) => {
    const m = part(name, BOX, color, x, y, z, sx, sy, sz);
    m.rotation.x = rx;
    parent.add(m);
    return m;
  };

  // The barrel runs along y = 0, from the muzzle back to the breech.
  const barrel = part('barrel', new THREE.CylinderGeometry(0.5, 0.5, 1, 8).rotateX(Math.PI / 2), BARREL, 0, 0, 0.064, 0.014, 0.014, 0.128);
  root.add(barrel);

  const slide = joint('slide', 0, 0);
  add(slide, 'muzzleRing', STEEL, 0, 0.001, 0.016, 0.027, 0.026, 0.024);
  for (const x of [-0.0105, 0.0105]) add(slide, 'rail', STEEL, x, -0.004, 0.077, 0.006, 0.017, 0.1);
  add(slide, 'breech', STEEL, 0, 0.001, 0.168, 0.028, 0.028, 0.084);
  add(slide, 'safety', FRAME, -0.016, 0.004, 0.19, 0.005, 0.008, 0.022);
  add(slide, 'frontSight', FRAME, 0, 0.018, 0.012, 0.004, 0.008, 0.01);
  add(slide, 'frontDot', SIGHT, 0, 0.019, 0.0175, 0.002, 0.003, 0.001);
  for (const x of [-0.0065, 0.0065]) {
    add(slide, 'rearSight', FRAME, x, 0.019, 0.202, 0.006, 0.008, 0.008);
    add(slide, 'rearDot', SIGHT, x, 0.02, 0.2065, 0.002, 0.003, 0.001);
  }
  root.add(slide);

  const hammer = joint('hammer', 0, -0.004, 0.211);
  add(hammer, 'spur', FRAME, 0, 0.009, 0.004, 0.008, 0.02, 0.008, 0.35);
  root.add(hammer);

  add(root, 'dustCover', FRAME, 0, -0.019, 0.082, 0.024, 0.014, 0.11);
  add(root, 'frame', FRAME, 0, -0.022, 0.168, 0.027, 0.02, 0.08);
  add(root, 'beavertail', FRAME, 0, -0.02, 0.212, 0.022, 0.012, 0.014);
  // Squared trigger guard: the front upright and the bottom.
  add(root, 'guardFront', FRAME, 0, -0.045, 0.098, 0.009, 0.028, 0.007);
  add(root, 'guardBottom', FRAME, 0, -0.059, 0.125, 0.009, 0.006, 0.058);
  add(root, 'trigger', BARREL, 0, -0.042, 0.133, 0.006, 0.022, 0.006, -0.3);

  const gripAt = (name: string, down: number) => {
    const g = joint(name, 0, -0.025, 0.175);
    g.rotation.x = -GRIP_LEAN;
    g.position.z += Math.sin(GRIP_LEAN) * down;
    g.position.y -= Math.cos(GRIP_LEAN) * down;
    return g;
  };
  const grip = gripAt('grip', 0.045);
  add(grip, 'gripCore', FRAME, 0, 0, 0, 0.028, 0.094, 0.05);
  for (const x of [-0.016, 0.016]) add(grip, 'gripPanel', GRIP, x, -0.002, 0, 0.005, 0.08, 0.042);
  root.add(grip);

  // The magazine slides along the grip, so it hangs in a group that leans the same way.
  const magazine = new THREE.Group();
  magazine.name = 'magazine';
  const well = gripAt('magazineWell', 0.045);
  add(magazine, 'magazineBody', BARREL, 0, 0, 0, 0.02, 0.09, 0.034);
  add(magazine, 'magazinePlate', STEEL, 0, -0.051, -0.002, 0.031, 0.01, 0.056);
  well.add(magazine);
  root.add(well);

  const rightHand = joint('rightHand', 0, 0, 0);
  add(rightHand, 'palm', skin, 0.012, -0.068, 0.2, 0.036, 0.068, 0.04, -GRIP_LEAN);
  add(rightHand, 'fingers', skin, -0.006, -0.082, 0.156, 0.05, 0.056, 0.02, -GRIP_LEAN);
  add(rightHand, 'triggerFinger', skin, 0.019, -0.038, 0.148, 0.014, 0.014, 0.055);
  add(rightHand, 'thumb', skin, -0.022, -0.036, 0.178, 0.016, 0.018, 0.058);
  rightHand.add(forearm(skin, sleeve, new THREE.Vector3(0.014, -0.085, 0.215), new THREE.Vector3(0.12, -0.2, 0.46)));
  root.add(rightHand);

  const leftHand = joint('leftHand', 0, 0, 0);
  add(leftHand, 'palm', skin, -0.032, -0.082, 0.17, 0.03, 0.06, 0.05, -GRIP_LEAN);
  add(leftHand, 'fingers', skin, -0.004, -0.1, 0.144, 0.056, 0.042, 0.02, -GRIP_LEAN);
  add(leftHand, 'thumb', skin, -0.026, -0.044, 0.152, 0.014, 0.016, 0.045);
  leftHand.add(forearm(skin, sleeve, new THREE.Vector3(-0.036, -0.1, 0.185), new THREE.Vector3(-0.19, -0.23, 0.38)));
  root.add(leftHand);

  const flash = new THREE.Group();
  flash.name = 'flash';
  const glow = new THREE.MeshBasicMaterial({ color: 0xffc45a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const star = new THREE.OctahedronGeometry(1, 0);
  for (const [sx, sy, sz] of [[0.012, 0.012, 0.055], [0.04, 0.006, 0.012], [0.006, 0.04, 0.012]]) {
    const m = new THREE.Mesh(star, glow);
    m.scale.set(sx, sy, sz);
    m.position.z = -sz * 0.6;
    flash.add(m);
  }
  flash.visible = false;
  root.add(flash);

  return { root, slide, hammer, magazine, leftHand, flash };
}

/** A wrist and a sleeve running from the hand off the bottom of the screen. */
function forearm(skin: number, sleeve: number, wrist: THREE.Vector3, elbow: THREE.Vector3): THREE.Group {
  const arm = new THREE.Group();
  arm.name = 'forearm';
  const way = elbow.clone().sub(wrist);
  const length = way.length();
  arm.position.copy(wrist);
  arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
  const wristMesh = part('wrist', frustum(1.2), skin, 0, length * 0.1, 0, 0.042, length * 0.2, 0.038);
  const sleeveMesh = new THREE.Mesh(frustum(1.35), flatMaterial(sleeve));
  sleeveMesh.name = 'sleeve';
  sleeveMesh.position.y = length * 0.6;
  sleeveMesh.scale.set(0.06, length * 0.8, 0.056);
  arm.add(wristMesh, sleeveMesh);
  return arm;
}
