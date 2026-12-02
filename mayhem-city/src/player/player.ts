import RAPIER, { type Collider, type KinematicCharacterController, type RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DEFAULT_STYLE, styleFits, type PersonStyle } from '../core/city';
import { DEG, facingToYaw, round, yawToFacing } from '../core/math';
import type { GameModule } from '../core/module';
import { GRAVITY, type World } from '../core/world';
import { personCapsule } from '../people/people';
import { applyWalk, buildPerson, personDims, randomLook, type PersonLook } from '../people/personModel';

export const WALK_SPEED = 4;
export const RUN_SPEED = 8;
export const JUMP_SPEED = 5;

/** What the player wants to do this step: from the keyboard, or set by a test (`mc.setInput`). */
export interface PlayerIntent {
  /** -1 back … 1 forward. */
  forward: number;
  /** -1 left … 1 right. */
  right: number;
  run: boolean;
  jump: boolean;
}

export const idleIntent = (): PlayerIntent => ({ forward: 0, right: 0, run: false, jump: false });

/** You: a person moved by Rapier's character controller (walks, collides, steps up, jumps). */
export class PlayerModule implements GameModule {
  readonly id = 'player';
  intent: PlayerIntent = idleIntent();
  /** Heading, three.js rotation.y in radians (0 = facing north). Set directly by mouse look. */
  yaw = 0;
  grounded = false;
  look!: PersonLook;
  mesh!: THREE.Group;
  private body!: RigidBody;
  private collider!: Collider;
  private controller!: KinematicCharacterController;
  private vy = 0;
  private centerY = 0;
  private eyeY = 0;
  /** Walk animation: where in the stride, and how much of it (0 standing). */
  private stride = 0;
  private swing = 0;
  private lastX = 0;
  private lastZ = 0;

  /** `style` is used when it is a man's style; you are a man. */
  constructor(private readonly style?: PersonStyle) {}

  init(world: World): void {
    const spawn = world.city.player;
    const style = this.style && styleFits(this.style, 'male') ? this.style : DEFAULT_STYLE.male;
    this.look = randomLook(world.rng.fork('player'), 'male', style);
    this.mesh = buildPerson(this.look);
    this.mesh.name = 'player';
    world.scene.add(this.mesh);

    const cap = personCapsule(this.look.height);
    this.centerY = cap.centerY;
    this.eyeY = personDims(this.look).eyeY;
    this.body = world.physics.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, cap.centerY + 0.02, spawn.z),
    );
    this.collider = world.physics.createCollider(RAPIER.ColliderDesc.capsule(cap.halfHeight, cap.radius), this.body);
    this.controller = world.physics.createCharacterController(0.02);
    this.controller.enableAutostep(0.35, 0.2, true);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle(50 * DEG);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.yaw = facingToYaw(spawn.facing);
    this.syncMesh();
    this.rememberPosition();
  }

  update(dt: number): void {
    const { forward, right, run, jump } = this.intent;
    let mx = 0;
    let mz = 0;
    const len = Math.hypot(forward, right);
    if (len > 0) {
      const speed = (run ? RUN_SPEED : WALK_SPEED) / Math.max(1, len);
      const s = Math.sin(this.yaw);
      const c = Math.cos(this.yaw);
      // forward = (-sin, -cos), right = (cos, -sin) for a model that faces -z
      mx = (-s * forward + c * right) * speed;
      mz = (-c * forward - s * right) * speed;
    }
    // On the ground: no downward push (snap-to-ground keeps us there). Rapier lets a purely
    // vertical move sink through the ground when standing still, so never ask for one there.
    if (this.grounded && this.vy <= 0) this.vy = 0;
    if (jump && this.grounded) this.vy = JUMP_SPEED;
    if (!this.grounded || this.vy > 0) this.vy += GRAVITY * dt;

    this.controller.computeColliderMovement(this.collider, { x: mx * dt, y: this.vy * dt, z: mz * dt });
    const m = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
  }

  afterPhysics(dt: number): void {
    this.syncMesh();
    this.animate(dt);
  }

  /** Walk the legs from how far you really moved, so they stop when something blocks you. */
  private animate(dt: number): void {
    if (dt <= 0) return;
    const speed = Math.hypot(this.mesh.position.x - this.lastX, this.mesh.position.z - this.lastZ) / dt;
    this.rememberPosition();
    const target = this.grounded ? Math.min(1.25, speed / 1.4) : 0;
    this.swing += (target - this.swing) * Math.min(1, dt * 10);
    this.stride = (this.stride + dt * Math.min(2.2, speed * 0.45) * Math.PI * 2) % (Math.PI * 2);
    applyWalk(this.mesh, this.stride, this.swing < 0.01 ? 0 : this.swing);
  }

  private rememberPosition(): void {
    this.lastX = this.mesh.position.x;
    this.lastZ = this.mesh.position.z;
  }

  /** Put the player somewhere at once (tests, respawn). */
  teleport(x: number, z: number, facing?: number): void {
    const p = { x, y: this.centerY + 0.02, z };
    this.body.setTranslation(p, true);
    this.body.setNextKinematicTranslation(p);
    this.vy = 0;
    if (facing !== undefined) this.yaw = facingToYaw(facing);
    this.syncMesh();
    this.rememberPosition();
  }

  /** Your physics body, so your own bullets can leave it out. */
  get rigidBody(): RigidBody {
    return this.body;
  }

  /** World position of the eyes, for the first-person camera. */
  eyePosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y - this.centerY + this.eyeY, t.z);
  }

  get position(): THREE.Vector3 {
    return this.mesh.position;
  }

  private syncMesh(): void {
    const t = this.body.translation();
    this.mesh.position.set(t.x, t.y - this.centerY, t.z);
    this.mesh.rotation.y = this.yaw;
  }

  snapshot() {
    const p = this.mesh.position;
    return {
      x: round(p.x),
      y: round(p.y),
      z: round(p.z),
      facing: round(yawToFacing(this.yaw), 2),
      grounded: this.grounded,
      height: round(this.look.height, 3),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.mesh);
    world.physics.removeCharacterController(this.controller);
  }
}
