import * as THREE from 'three';
import { clamp } from '../core/math';
import { MUZZLE, type PistolModule } from '../weapon/pistol';
import { buildPistol, type PistolModel } from '../weapon/pistolModel';

const SLIDE_TRAVEL = 0.045;
const RECOIL_TIME = 0.1;
const FLASH_TIME = 0.04;
/** Where the gun turns when it kicks or dips: in the grip. */
const PIVOT = new THREE.Vector3(0, -0.06, 0.18);

/**
 * The gun you hold, in first person. It lives in its own scene with its own camera at the origin
 * and is drawn over the world, so it never pokes into a wall or a person. The pose follows the
 * pistol's simulation state, so pause and slow motion apply to it too.
 */
export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.01, 10);
  private readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
  private readonly model: PistolModel;
  private readonly body = new THREE.Group();
  private emptied = false;

  constructor(skin: number, sleeve: number) {
    this.model = buildPistol(skin, sleeve);
    // `root` sits at the muzzle; `body` turns everything about the grip.
    const holder = new THREE.Group();
    holder.position.copy(MUZZLE);
    holder.rotation.y = 0.05;
    this.body.position.copy(PIVOT);
    this.model.root.position.copy(PIVOT).negate();
    this.body.add(this.model.root);
    holder.add(this.body);
    this.scene.add(holder, new THREE.HemisphereLight(0xdcecff, 0x5d6b40, 1.3), this.sun);
  }

  /** `world` is the first-person camera: same lens, and its turn says where the sun is. */
  update(pistol: PistolModule, world: THREE.PerspectiveCamera, sunDirection: THREE.Vector3): void {
    if (this.camera.aspect !== world.aspect || this.camera.fov !== world.fov) {
      this.camera.aspect = world.aspect;
      this.camera.fov = world.fov;
      this.camera.updateProjectionMatrix();
    }
    this.sun.position.copy(sunDirection).applyQuaternion(world.quaternion.clone().invert());

    const { magazine: ammo, sinceShot } = pistol;
    const { slide, hammer, magazine, leftHand, flash } = this.model;
    const kick = sinceShot < RECOIL_TIME ? 1 - sinceShot / RECOIL_TIME : 0;
    const p = ammo.progress;
    // 0 → 1 → 0 over the reload: the gun comes up, in and tipped, so you see the magazine, and back.
    const dip = ammo.reloading ? Math.min(1, p / 0.15, (1 - p) / 0.15) : 0;
    if (ammo.rounds === 0) this.emptied = true;
    if (!ammo.reloading) this.emptied = false;

    this.body.position.copy(PIVOT).add(new THREE.Vector3(-0.045 * dip, 0.03 * dip, 0.018 * kick));
    this.body.rotation.set(0.13 * kick + 0.35 * dip, 0, 0.5 * dip);
    const locked = this.emptied && p < 0.85;
    slide.position.z = locked ? SLIDE_TRAVEL * 0.8 : sinceShot < RECOIL_TIME ? SLIDE_TRAVEL * kick : 0;
    hammer.rotation.x = sinceShot < 0.03 ? 0 : 0.35;

    // Old magazine out (0.15…0.35), new one in with the left hand (0.45…0.7).
    const out = ammo.reloading ? (p < 0.45 ? clamp((p - 0.15) / 0.2, 0, 1) : 1 - clamp((p - 0.45) / 0.25, 0, 1)) : 0;
    magazine.position.y = -0.2 * out;
    magazine.visible = !(ammo.reloading && p > 0.35 && p < 0.45);
    leftHand.position.set(-0.01 * out, -0.2 * out, 0.02 * out);

    flash.visible = sinceShot < FLASH_TIME;
    flash.rotation.z = pistol.shots * 2.4;
  }
}
