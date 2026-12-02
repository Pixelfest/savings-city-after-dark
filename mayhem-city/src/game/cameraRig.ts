import * as THREE from 'three';
import { DEG, clamp } from '../core/math';
import type { PlayerModule } from '../player/player';
import type { FrameInput } from './input';

export type ViewMode = 'top' | 'fps';
export type Projection = 'perspective' | 'ortho';

const FOV = 55;
const MIN_DIST = 4;
const MAX_DIST = 450;
const MIN_PITCH = 15 * DEG;
const MAX_PITCH = 89 * DEG;
const LOOK_SENSITIVITY = 0.0022;

/**
 * The cameras. Top view: a tilted city-builder camera around a point on the ground (perspective,
 * or orthographic as an option). First person: at the player's eyes. The cameras move in real
 * time, not on the simulation clock, so you can look around while the world is paused or slowed.
 */
export class CameraRig {
  readonly perspective = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
  readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 3000);
  mode: ViewMode = 'top';
  projection: Projection = 'perspective';
  /** Top view: the point on the ground the camera looks at. */
  readonly target = new THREE.Vector3();
  /** Top view: 0 = looking north. */
  yaw = 0;
  pitch = 55 * DEG;
  distance = 30;
  /** First person: looking up (+) or down (-). */
  fpsPitch = 0;
  private aspect = 1;

  get camera(): THREE.Camera {
    return this.mode === 'top' && this.projection === 'ortho' ? this.orthographic : this.perspective;
  }

  setViewDistance(d: number): void {
    this.perspective.far = d * 1.2;
    this.perspective.updateProjectionMatrix();
  }

  resize(width: number, height: number): void {
    this.aspect = width / Math.max(1, height);
    this.perspective.aspect = this.aspect;
    this.perspective.updateProjectionMatrix();
  }

  update(realDt: number, input: FrameInput, player: PlayerModule): void {
    if (this.mode === 'fps') this.updateFps(input, player);
    else this.updateTop(realDt, input);
  }

  /** The point shadows and detail should centre on. */
  focus(player: PlayerModule): THREE.Vector3 {
    return this.mode === 'fps' ? player.position : this.target;
  }

  /**
   * Mouse look. With the pointer captured (click) the mouse moves the view; without it (the
   * browser refused the capture, or it is not allowed) dragging with a button held does the same.
   */
  private updateFps(input: FrameInput, player: PlayerModule): void {
    const dx = input.look.x + input.pan.x + input.rotate.x;
    const dy = input.look.y + input.pan.y + input.rotate.y;
    player.yaw -= dx * LOOK_SENSITIVITY;
    this.fpsPitch = clamp(this.fpsPitch - dy * LOOK_SENSITIVITY, -85 * DEG, 85 * DEG);
    this.followPlayer(player);
  }

  /** First person: put the camera at the player's eyes. */
  followPlayer(player: PlayerModule): void {
    player.eyePosition(this.perspective.position);
    this.perspective.rotation.set(this.fpsPitch, player.yaw, 0, 'YXZ');
  }

  private updateTop(realDt: number, input: FrameInput): void {
    const k = input.keys;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    // Keyboard pan, relative to the view, faster when zoomed out.
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const rgt = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const speed = this.distance * 1.2 * realDt;
    this.target.x += (-s * fwd + c * rgt) * speed;
    this.target.z += (-c * fwd - s * rgt) * speed;
    const turn = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
    this.yaw -= turn * 1.6 * realDt;

    // Drag pan: the ground follows the mouse.
    const perPixel = (2 * this.distance * Math.tan((FOV / 2) * DEG)) / Math.max(1, window.innerHeight);
    this.target.x += (-c * input.pan.x - s * input.pan.y) * perPixel;
    this.target.z += (s * input.pan.x - c * input.pan.y) * perPixel;
    // Right-drag: rotate and tilt.
    this.yaw -= input.rotate.x * 0.005;
    this.pitch = clamp(this.pitch + input.rotate.y * 0.004, MIN_PITCH, MAX_PITCH);
    this.distance = clamp(this.distance * Math.exp(input.wheel * 0.001), MIN_DIST, MAX_DIST);
    this.placeTop();
  }

  /** Position both top-view cameras from target, yaw, pitch and distance. */
  placeTop(): void {
    const horizontal = this.distance * Math.cos(this.pitch);
    const cam = this.perspective;
    cam.position.set(
      this.target.x + Math.sin(this.yaw) * horizontal,
      this.target.y + this.distance * Math.sin(this.pitch),
      this.target.z + Math.cos(this.yaw) * horizontal,
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(this.target);

    const o = this.orthographic;
    const h = this.distance * Math.tan((FOV / 2) * DEG);
    o.left = -h * this.aspect;
    o.right = h * this.aspect;
    o.top = h;
    o.bottom = -h;
    o.position.copy(cam.position);
    o.quaternion.copy(cam.quaternion);
    o.updateProjectionMatrix();
  }

  /** Point the top view at a spot, keeping zoom and angle. */
  lookAt(x: number, z: number): void {
    this.target.set(x, 0, z);
    this.placeTop();
  }

  /** Where the camera stands, for snapshots. */
  state() {
    const p = this.camera.position;
    return { mode: this.mode, projection: this.projection, x: p.x, y: p.y, z: p.z };
  }
}
