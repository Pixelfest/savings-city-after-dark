import RAPIER, { type RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { PersonSpec } from '../core/city';
import { facingToYaw, round, yawToFacing } from '../core/math';
import type { GameModule } from '../core/module';
import { Rng } from '../core/rng';
import type { World } from '../core/world';
import { buildPerson, randomLook, type PersonLook } from './personModel';

export const PERSON_RADIUS = 0.28;

export interface Person {
  id: string;
  look: PersonLook;
  mesh: THREE.Group;
  body: RigidBody;
}

/** A capsule for a person of this height, centred at half the height. */
export function personCapsule(height: number): { halfHeight: number; radius: number; centerY: number } {
  return { halfHeight: Math.max(0.05, height / 2 - PERSON_RADIUS), radius: PERSON_RADIUS, centerY: height / 2 };
}

/**
 * The other people in the world. For now they stand still (kinematic capsules, so you can bump
 * into them). With thousands of people this becomes instanced meshes and flat arrays; the
 * module's outside (spawn from the city file, snapshot) stays the same.
 */
export class PeopleModule implements GameModule {
  readonly id = 'people';
  readonly people: Person[] = [];
  readonly group = new THREE.Group();

  init(world: World): void {
    this.group.name = 'people';
    world.scene.add(this.group);
    for (const spec of world.city.people) this.spawn(world, spec);
  }

  spawn(world: World, spec: PersonSpec): Person {
    const rng = spec.seed !== undefined ? new Rng(spec.seed) : world.rng.fork(`person:${spec.id}`);
    const look = randomLook(rng);
    const mesh = buildPerson(look);
    const yaw = facingToYaw(spec.facing);
    mesh.position.set(spec.x, 0, spec.z);
    mesh.rotation.y = yaw;
    this.group.add(mesh);

    const cap = personCapsule(look.height);
    const body = world.physics.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(spec.x, cap.centerY, spec.z)
        .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0))),
    );
    world.physics.createCollider(RAPIER.ColliderDesc.capsule(cap.halfHeight, cap.radius), body);
    const person: Person = { id: spec.id, look, mesh, body };
    this.people.push(person);
    return person;
  }

  snapshot() {
    return this.people.map((p) => ({
      id: p.id,
      x: round(p.mesh.position.x),
      y: round(p.mesh.position.y),
      z: round(p.mesh.position.z),
      facing: round(yawToFacing(p.mesh.rotation.y), 2),
      height: round(p.look.height, 3),
    }));
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
  }
}
