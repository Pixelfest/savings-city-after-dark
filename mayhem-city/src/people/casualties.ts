import RAPIER, { type KinematicCharacterController } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DEG } from '../core/math';
import type { Rng } from '../core/rng';
import { GRAVITY, type World } from '../core/world';
import { sever, type ModelHit } from './anatomy';
import { canBeWounded, condition, healthy, severs, takeHit, type Health } from './damage';
import type { GoreModule } from './gore';
import type { Person } from './people';
import { blend, capture, crawling, flinching, lyingDead, running, type Posture } from './reactions';

/**
 * Everyone who has been hit, or frightened: what they are doing, where they go, how they are
 * posed and where they bleed. The rules are in damage.ts; this acts them out.
 */
export type Action = 'flinch' | 'flee' | 'fall' | 'crawl' | 'die' | 'dead';

const RUN_SPEED = 4.2;
const WOUNDED_SPEED = 2.8;
const CRAWL_SPEED = 0.4;
/** Stride cycles per second. */
const RUN_CADENCE = 1.8;
const CRAWL_CADENCE = 0.6;
const FLINCH_TIME = 0.35;
const FALL_TIME = 0.7;
const DIE_TIME = 0.6;
/** How long a wound keeps spurting, and a body keeps dripping, in seconds. */
const BLEED_TIME = 7;
/** Drips from a runner and the trail behind a crawler stop this long after the last wound. */
const TRAIL_TIME = 25;
/** How close a bullet must pass to frighten a child. */
const SCARE_RADIUS = 2.5;

export interface Casualty {
  person: Person;
  health: Health;
  action: Action;
  /** Seconds in this action. */
  time: number;
  /** The pose it started from, to move on from smoothly. */
  from: Posture;
  /** Which way to get away, as a yaw. */
  heading: number;
  phase: number;
  onBack: boolean;
  /** Stumps, and how long ago each was made. */
  stumps: { mesh: THREE.Object3D; age: number }[];
  grounded: boolean;
  fallSpeed: number;
  /** Seconds since the last wound. */
  sinceHit: number;
  /** Seconds of hardly getting anywhere while running. */
  stuck: number;
  sinceDrip: number;
  sinceSpurt: number;
  trail: THREE.Vector2;
}

/** The yaw that faces along (x, z); a model faces -z. */
const yawTowards = (x: number, z: number) => Math.atan2(-x, -z);

export class Casualties {
  readonly all = new Map<Person, Casualty>();
  private controller!: KinematicCharacterController;
  private rng!: Rng;
  private world!: World;
  gore: GoreModule | null = null;
  /** Bodies that are not ground: people and the player. */
  isBody: (handle: number) => boolean = () => false;

  init(world: World): void {
    this.world = world;
    this.rng = world.rng.fork('casualties');
    this.controller = world.physics.createCharacterController(0.02);
    this.controller.enableAutostep(0.35, 0.2, true);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle(50 * DEG);
  }

  dispose(world: World): void {
    world.physics.removeCharacterController(this.controller);
    this.all.clear();
  }

  /** The height of the ground (or kerb, or roof) under a point. */
  groundAt(x: number, y: number, z: number): number {
    const ray = new RAPIER.Ray({ x, y: y + 0.6, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.physics.castRay(ray, 30, true, undefined, undefined, undefined, undefined, (c) => !this.isBody(c.parent()?.handle ?? -1));
    return hit ? y + 0.6 - hit.timeOfImpact : 0;
  }

  /** A bullet in someone. `hit` comes from their posed model; `from` is who fired. */
  shoot(person: Person, hit: ModelHit, direction: THREE.Vector3, from: THREE.Vector3): void {
    if (!canBeWounded(person.kind)) return;
    const c = this.of(person, from);
    const wasDead = c.health.dead;
    const { position } = person.mesh;
    const ground = this.groundAt(position.x, position.y, position.z);
    const cut = severs(hit.zone) ? sever(person.mesh, person.look, hit) : null;
    if (cut) {
      c.stumps.push({ mesh: cut.stump, age: 0 });
      this.gore?.fling(cut.piece, cut.position, cut.quaternion, direction, ground);
    }
    this.gore?.spray(hit.point, direction, ground, hit.zone === 'head' ? 45 : cut ? 35 : 18);
    // A hit on a stump hurts, but takes nothing more off.
    if (!severs(hit.zone) || cut) takeHit(c.health, hit.zone, hit.side);
    person.revision++;
    c.sinceHit = 0;

    c.heading = yawTowards(position.x - from.x, position.z - from.z) + this.rng.range(-0.5, 0.5);
    if (wasDead) return;
    const state = condition(c.health);
    const down = c.action === 'fall' || c.action === 'crawl';
    if (state === 'dead') {
      // Knocked the way the bullet was going; someone already down stays on their front.
      const facing = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), person.mesh.rotation.y);
      c.onBack = !down && facing.dot(direction) < 0;
      this.begin(c, 'die');
    } else if (state === 'crawl') {
      if (!down) this.begin(c, 'fall');
    } else this.begin(c, 'flinch');
  }

  /** A bullet went from `a` to `b`: children near it run. */
  scare(children: readonly Person[], a: THREE.Vector3, b: THREE.Vector3, from: THREE.Vector3): void {
    const segment = new THREE.Line3(a, b);
    const chest = new THREE.Vector3();
    const near = new THREE.Vector3();
    for (const person of children) {
      if (this.all.has(person)) continue;
      const p = person.mesh.position;
      chest.set(p.x, p.y + person.look.height * 0.6, p.z);
      if (segment.closestPointToPoint(chest, true, near).distanceTo(chest) > SCARE_RADIUS) continue;
      const c = this.of(person, from);
      c.heading = yawTowards(p.x - from.x, p.z - from.z) + this.rng.range(-0.5, 0.5);
      this.begin(c, 'flee');
    }
  }

  /** The record of someone, made the first time something happens to them. */
  private of(person: Person, from: THREE.Vector3): Casualty {
    let c = this.all.get(person);
    if (c) return c;
    const p = person.mesh.position;
    c = {
      person,
      health: healthy(),
      action: 'flee',
      time: 0,
      from: capture(person.mesh),
      heading: yawTowards(p.x - from.x, p.z - from.z),
      phase: person.phase,
      onBack: false,
      stumps: [],
      grounded: true,
      fallSpeed: 0,
      sinceHit: 0,
      stuck: 0,
      sinceDrip: 0,
      sinceSpurt: 0,
      trail: new THREE.Vector2(p.x, p.z),
    };
    this.all.set(person, c);
    person.wounded = true;
    // From standing furniture to someone who moves.
    person.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    const t = person.body.translation();
    person.body.setTranslation({ x: t.x, y: t.y + 0.02, z: t.z }, true);
    person.body.setNextKinematicTranslation({ x: t.x, y: t.y + 0.02, z: t.z });
    return c;
  }

  private begin(c: Casualty, action: Action): void {
    c.action = action;
    c.time = 0;
    c.from = capture(c.person.mesh);
    // Down on the ground you no longer stand in anyone's way.
    if (action === 'fall' || action === 'die') c.person.body.setEnabled(false);
  }

  /** Before physics: decide and move. */
  update(dt: number): void {
    for (const c of this.all.values()) {
      if (c.action === 'dead') continue;
      c.time += dt;
      if (c.action === 'flinch' && c.time >= FLINCH_TIME) this.begin(c, 'flee');
      else if (c.action === 'fall' && c.time >= FALL_TIME) this.begin(c, 'crawl');
      else if (c.action === 'die' && c.time >= DIE_TIME) this.finishDying(c);
      if (c.action === 'flee') this.run(c, dt);
      else if (c.action === 'crawl') this.crawl(c, dt);
    }
  }

  private turn(c: Casualty, dt: number): number {
    const mesh = c.person.mesh;
    // Back towards the middle before running into the edge of the field.
    const edge = this.world.city.ground.size / 2 - 3;
    const { x, z } = mesh.position;
    if (Math.max(Math.abs(x), Math.abs(z)) > edge) c.heading = yawTowards(-x, -z) + this.rng.range(-0.6, 0.6);
    const diff = Math.atan2(Math.sin(c.heading - mesh.rotation.y), Math.cos(c.heading - mesh.rotation.y));
    mesh.rotation.y += Math.sign(diff) * Math.min(Math.abs(diff), dt * 11);
    return mesh.rotation.y;
  }

  private run(c: Casualty, dt: number): void {
    const { body } = c.person;
    const yaw = this.turn(c, dt);
    const top = c.health.torsoHits ? WOUNDED_SPEED : RUN_SPEED;
    // Turn round first: nobody runs towards the gun to get away from it.
    const off = Math.atan2(Math.sin(c.heading - yaw), Math.cos(c.heading - yaw));
    const speed = top * Math.max(0.1, Math.cos(off));
    c.phase = (c.phase + dt * RUN_CADENCE * (top / RUN_SPEED) * Math.PI * 2) % (Math.PI * 2);
    if (c.grounded) c.fallSpeed = 0;
    else c.fallSpeed += GRAVITY * dt;
    const collider = body.collider(0);
    this.controller.computeColliderMovement(collider, { x: -Math.sin(yaw) * speed * dt, y: c.fallSpeed * dt, z: -Math.cos(yaw) * speed * dt });
    const m = this.controller.computedMovement();
    c.grounded = this.controller.computedGrounded();
    // Something in the way: pick another direction.
    c.stuck = Math.hypot(m.x, m.z) < speed * dt * 0.4 ? c.stuck + dt : 0;
    if (c.stuck > 0.25) {
      c.heading += (this.rng.range(0, 1) < 0.5 ? -1 : 1) * this.rng.range(0.8, 1.8);
      c.stuck = 0;
    }
    const t = body.translation();
    body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
  }

  private crawl(c: Casualty, dt: number): void {
    const { mesh } = c.person;
    const yaw = this.turn(c, dt * 0.2);
    c.phase = (c.phase + dt * CRAWL_CADENCE * Math.PI * 2) % (Math.PI * 2);
    // In heaves: faster while an arm pulls. Hardly at all until turned away.
    const off = Math.atan2(Math.sin(c.heading - yaw), Math.cos(c.heading - yaw));
    const speed = CRAWL_SPEED * (0.4 + 1.2 * Math.abs(Math.cos(c.phase))) * Math.max(0.1, Math.cos(off));
    mesh.position.x -= Math.sin(yaw) * speed * dt;
    mesh.position.z -= Math.cos(yaw) * speed * dt;
    mesh.position.y = this.groundAt(mesh.position.x, mesh.position.y, mesh.position.z);
  }

  private finishDying(c: Casualty): void {
    c.action = 'dead';
    c.time = 0;
    const { mesh, look } = c.person;
    blend(mesh, c.from, lyingDead(look, c.onBack), 1);
    c.person.revision++;
    mesh.updateMatrixWorld(true);
    const chest = (mesh.getObjectByName('torso') ?? mesh).getWorldPosition(new THREE.Vector3());
    this.gore?.pool(chest.x, this.groundAt(chest.x, chest.y, chest.z), chest.z, 0.25 + look.height * 0.2);
  }

  /** After physics: follow the bodies, pose the models and let the wounds bleed. */
  afterPhysics(dt: number): void {
    for (const c of this.all.values()) {
      const { person, action, time } = c;
      const { mesh, look, body } = person;
      if (body.isEnabled()) {
        const t = body.translation();
        mesh.position.set(t.x, t.y - look.height / 2 - 0.02, t.z);
      }
      if (action !== 'dead') {
        if (action === 'flinch') blend(mesh, c.from, flinching(), Math.min(1, time / 0.1));
        else if (action === 'flee') blend(mesh, c.from, running(c.phase, c.health), Math.min(1, time / 0.2));
        else if (action === 'fall') blend(mesh, c.from, crawling(look, c.phase), Math.min(1, time / FALL_TIME) ** 2);
        else if (action === 'crawl') blend(mesh, c.from, crawling(look, c.phase), 1);
        else blend(mesh, c.from, lyingDead(look, c.onBack), Math.min(1, time / DIE_TIME) ** 2);
        person.revision++;
      } else c.time += dt;
      this.bleed(c, dt);
    }
  }

  private bleed(c: Casualty, dt: number): void {
    const gore = this.gore;
    if (!gore || (!c.health.lost.length && !c.health.torsoHits && !c.health.dead)) return;
    const { mesh } = c.person;
    for (const s of c.stumps) s.age += dt;
    c.sinceSpurt += dt;
    c.sinceDrip += dt;
    c.sinceHit += dt;
    const at = new THREE.Vector3();
    if (c.sinceSpurt >= 0.07) {
      c.sinceSpurt = 0;
      const fresh = c.stumps.filter((s) => s.age < BLEED_TIME);
      if (fresh.length) mesh.updateMatrixWorld(true);
      for (const s of fresh) {
        s.mesh.getWorldPosition(at);
        // Spurts weaken as time goes on.
        gore.drip(at, mesh.position.y, 1.8 * (1 - s.age / BLEED_TIME));
      }
    }
    const moved = Math.hypot(mesh.position.x - c.trail.x, mesh.position.z - c.trail.y);
    if (c.sinceHit > TRAIL_TIME) return;
    if (c.action === 'crawl' && moved > 0.12) {
      c.trail.set(mesh.position.x, mesh.position.z);
      gore.splat(mesh.position.x, mesh.position.y, mesh.position.z, this.rng.range(0.07, 0.13));
    } else if (c.action === 'flee' && c.sinceDrip > 0.25) {
      c.sinceDrip = 0;
      at.set(mesh.position.x, mesh.position.y + c.person.look.height * 0.55, mesh.position.z);
      gore.drip(at, mesh.position.y);
    }
  }
}
