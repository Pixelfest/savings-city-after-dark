import RAPIER, { type RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { DEFAULT_STYLE, styleFits, type BodyKind, type HairStyle, type PersonSpec, type PersonStyle, type Pose } from '../core/city';
import { facingToYaw, round, yawToFacing } from '../core/math';
import type { GameModule } from '../core/module';
import { Rng } from '../core/rng';
import type { World } from '../core/world';
import { PeopleBatches } from './batches';
import { WALK_CADENCE, applyWalk, buildPerson, randomLook, rigOf, type PersonLook } from './personModel';

export const PERSON_RADIUS = 0.28;

export interface Person {
  id: string;
  kind: BodyKind;
  pose: Pose;
  look: PersonLook;
  mesh: THREE.Group;
  body: RigidBody;
  /** Where in the stride a walking person is, in radians. */
  phase: number;
}

/** One person as tests see them: found by `id` (`window.mc.target(id)`). */
export interface PersonSnapshot {
  id: string;
  kind: BodyKind;
  pose: Pose;
  style: PersonStyle;
  /** Hair or hat. */
  hair: HairStyle;
  x: number;
  y: number;
  z: number;
  facing: number;
  height: number;
}

/**
 * A capsule for a person of this height, centred at half the height. Smaller people get a
 * thinner capsule, so a child does not take up as much room as an adult.
 */
export function personCapsule(height: number): { halfHeight: number; radius: number; centerY: number } {
  const radius = Math.min(PERSON_RADIUS, height * 0.18);
  return { halfHeight: Math.max(0.05, height / 2 - radius), radius, centerY: height / 2 };
}

/** The joint angles of one person, for tests (`mc.joints(id)`). */
export interface JointSnapshot {
  hipL: number;
  hipR: number;
  kneeL: number;
  kneeR: number;
  shoulderL: number;
  shoulderR: number;
  /** How far the body is lowered from standing height, in metres (0 or negative). */
  bob: number;
}

/**
 * The other people in the world. For now they stay where they are (fixed capsules, so you can
 * bump into them); walking ones walk on the spot. Each has a model (`mesh`: rig and named parts)
 * that is posed here but not drawn itself; `batches` draws everyone with a few draw calls.
 */
export class PeopleModule implements GameModule {
  readonly id = 'people';
  readonly people: Person[] = [];
  readonly batches = new PeopleBatches();
  /** The stride every walker advances by: each one's phase is this plus their own offset. */
  stride = 0;

  /** `style` overrides the model of everyone it fits (`?personStyle=`). */
  constructor(private readonly style?: PersonStyle) {}

  init(world: World): void {
    world.scene.add(this.batches.group);
    for (const spec of world.city.people) this.spawn(world, spec);
  }

  spawn(world: World, spec: PersonSpec): Person {
    const rng = spec.seed !== undefined ? new Rng(spec.seed) : world.rng.fork(`person:${spec.id}`);
    const kind = spec.kind ?? 'male';
    const pose = spec.pose ?? 'standing';
    const override = this.style && styleFits(this.style, kind) ? this.style : undefined;
    const look = randomLook(rng, kind, override ?? spec.style ?? DEFAULT_STYLE[kind]);
    // Replaced after drawing, so naming one changes nothing else about the person.
    if (spec.hair) look.hairStyle = spec.hair;
    // People with the same seed walk in step (handy for comparing models); others do not.
    const phaseRng = spec.seed !== undefined ? new Rng(spec.seed) : world.rng.fork(`walk:${spec.id}`);
    const phase = phaseRng.range(0, Math.PI * 2);
    const mesh = buildPerson(look, pose);
    if (pose === 'walking') applyWalk(mesh, phase);
    mesh.name = `person:${spec.id}`;
    const yaw = facingToYaw(spec.facing);
    mesh.position.set(spec.x, 0, spec.z);
    mesh.rotation.y = yaw;

    const cap = personCapsule(look.height);
    // Fixed while nobody moves: thousands of movable bodies cost time every step even standing
    // still. Whatever moves someone (walking about, being hit) changes the body's type then.
    const body = world.physics.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(spec.x, cap.centerY, spec.z)
        .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0))),
    );
    world.physics.createCollider(RAPIER.ColliderDesc.capsule(cap.halfHeight, cap.radius), body);
    const person: Person = { id: spec.id, kind, pose, look, mesh, body, phase };
    this.people.push(person);
    this.batches.add(person);
    return person;
  }

  update(dt: number): void {
    const step = dt * WALK_CADENCE * Math.PI * 2;
    this.stride = (this.stride + step) % (Math.PI * 2);
    for (const p of this.people) {
      if (p.pose !== 'walking') continue;
      p.phase = (p.phase + step) % (Math.PI * 2);
    }
  }

  /**
   * This person's model posed as they are right now, matrices included. Use it before anything
   * acts on the model (hits, breaking apart): people drawn as boxes or not at all are not posed.
   * After changing it, call `batches.redraw(person)`.
   */
  posed(person: Person): THREE.Group {
    if (person.pose === 'walking') applyWalk(person.mesh, person.phase);
    person.mesh.updateMatrixWorld(true);
    return person.mesh;
  }

  joints(id: string): JointSnapshot {
    const rig = rigOf(this.posed(this.byId(id)))!;
    const x = (g?: THREE.Group) => round(g?.rotation.x ?? 0);
    return {
      hipL: x(rig.hipL),
      hipR: x(rig.hipR),
      kneeL: x(rig.kneeL),
      kneeR: x(rig.kneeR),
      shoulderL: x(rig.shoulderL),
      shoulderR: x(rig.shoulderR),
      bob: round(rig.body.position.y),
    };
  }

  /** The person with this id (the ids come from the city file). Throws when there is none. */
  byId(id: string): Person {
    const p = this.people.find((x) => x.id === id);
    if (!p) throw new Error(`No person "${id}". Known: ${this.people.map((x) => x.id).join(', ')}`);
    return p;
  }

  snapshot(): PersonSnapshot[] {
    return this.people.map((p) => this.describe(p));
  }

  describe(p: Person): PersonSnapshot {
    return {
      id: p.id,
      kind: p.kind,
      pose: p.pose,
      style: p.look.style,
      hair: p.look.hairStyle,
      x: round(p.mesh.position.x),
      y: round(p.mesh.position.y),
      z: round(p.mesh.position.z),
      facing: round(yawToFacing(p.mesh.rotation.y), 2),
      height: round(p.look.height, 3),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.batches.group);
    this.batches.dispose();
  }
}
