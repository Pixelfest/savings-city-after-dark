import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { round } from '../core/math';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import { GRAVITY, type World } from '../core/world';
import type { Zone } from '../people/damage';
import type { PeopleModule, PersonHit } from '../people/people';
import type { PlayerModule } from '../player/player';
import { Magazine } from './magazine';

/**
 * Where the muzzle is, seen from the eyes (x right, y up, z back), in metres. The first-person
 * view model puts its barrel exactly here, so bullets leave the gun you see.
 */
export const MUZZLE = new THREE.Vector3(0.11, -0.1, -0.62);
/** A real 9 mm round does about 375 m/s; slower here, so you can see it fly. */
export const BULLET_SPEED = 150;
/** How far the crosshair looks for something to aim at. */
export const AIM_RANGE = 300;
const BULLET_LIFE = 2.5;
const TRACER_LENGTH = 1.2;
const MAX_MARKS = 60;
const PUFF_LIFE = 0.35;
const KEPT_HITS = 20;

export interface Hit {
  /** What was hit: a person's id, `ground`, or `wall` (the invisible edge of the field). */
  target: string;
  /** Which part of the person. */
  zone?: Zone;
  x: number;
  y: number;
  z: number;
}

export interface PistolSnapshot {
  rounds: number;
  reloading: boolean;
  /** Shots fired since the start. */
  shots: number;
  /** Bullets in the air. */
  bullets: { x: number; y: number; z: number }[];
  /** The last hits, oldest first. */
  hits: Hit[];
}

interface Bullet {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  travelled: number;
  age: number;
  /** Where it was fired from: people run away from there. */
  from: THREE.Vector3;
  mesh: THREE.Group;
  tracer: THREE.Mesh;
}

interface Target {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  person: PersonHit | null;
}

interface Puff {
  mesh: THREE.Group;
  velocities: THREE.Vector3[];
  age: number;
}

const BULLET_GEOMETRY = new THREE.CylinderGeometry(0.004, 0.0055, 0.028, 6).rotateX(-Math.PI / 2);
/** One metre long, ending at the origin and reaching back (+z). */
const TRACER_GEOMETRY = new THREE.BoxGeometry(0.004, 0.004, 1).translate(0, 0, 0.5);
const CHIP_GEOMETRY = new THREE.TetrahedronGeometry(0.025);
const MARK_GEOMETRY = new THREE.CircleGeometry(0.04, 7).rotateX(-Math.PI / 2);

/**
 * The handgun (a Beretta 92F): trigger, magazine and the bullets in the air. The simulation only;
 * the gun you see is game/viewModel.ts. Add it after the player, so shots leave from where you are
 * now.
 *
 * Aiming works like a 3D shooter: a ray from the eyes through the crosshair finds what you look
 * at, and the bullet flies from the muzzle to that point, with just enough lift to make up for
 * gravity on the way.
 */
export class PistolModule implements GameModule {
  readonly id = 'pistol';
  readonly magazine = new Magazine();
  /** Where you look up (+) or down, in radians. The game copies it from the camera. */
  pitch = 0;
  shots = 0;
  /** Seconds since the last shot (for the recoil and the flash). */
  sinceShot = Infinity;
  private triggerPulled = false;
  private reloadAsked = false;
  private readonly bullets: Bullet[] = [];
  private readonly puffs: Puff[] = [];
  private readonly marks: THREE.Mesh[] = [];
  private readonly hits: Hit[] = [];
  private readonly group = new THREE.Group();
  private rng!: Rng;
  private readonly bulletMaterial = new THREE.MeshBasicMaterial({ color: 0xe0a85a });
  private readonly tracerMaterial = new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.55, depthWrite: false });
  private readonly dustMaterial = new THREE.MeshBasicMaterial({ color: 0xcdbb92 });
  private readonly markMaterial = new THREE.MeshBasicMaterial({ color: 0x2c2418 });

  constructor(
    private readonly player: PlayerModule,
    private readonly people: PeopleModule,
  ) {}

  init(world: World): void {
    this.rng = world.rng.fork('pistol');
    this.group.name = 'pistol';
    world.scene.add(this.group);
  }

  /** Pull the trigger once. The shot happens in the next simulation step. */
  pull(): void {
    this.triggerPulled = true;
  }

  reload(): void {
    this.reloadAsked = true;
  }

  afterPhysics(dt: number, world: World): void {
    this.sinceShot += dt;
    this.magazine.update(dt);
    this.updateEffects(dt);
    for (let i = this.bullets.length - 1; i >= 0; i--) if (!this.fly(this.bullets[i], dt, world)) this.remove(i);

    if (this.reloadAsked) this.magazine.reload();
    this.reloadAsked = false;
    if (!this.triggerPulled) return;
    // A pull during a reload is lost; one that comes just too soon waits for the gun to be ready.
    if (this.magazine.reloading) this.triggerPulled = false;
    else if (this.magazine.fire()) {
      this.triggerPulled = false;
      this.shoot(world);
    }
  }

  private shoot(world: World): void {
    this.shots++;
    this.sinceShot = 0;
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.player.yaw, 0, 'YXZ'));
    const eye = this.player.eyePosition(new THREE.Vector3());
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(look);
    const muzzle = MUZZLE.clone().applyQuaternion(look).add(eye);

    // Pressed up against something: the muzzle is past it, so the bullet cannot start there.
    const reach = muzzle.clone().sub(eye);
    const blocked = this.cast(world, eye, reach.clone().normalize(), reach.length());
    if (blocked) return this.impact(world, blocked, forward, eye);

    const aim = this.cast(world, eye, forward, AIM_RANGE);
    const target = aim ? aim.point : forward.clone().multiplyScalar(AIM_RANGE).add(eye);
    const way = target.clone().sub(muzzle);
    // Closer than the muzzle: there is no flight to speak of.
    if (aim && way.dot(forward) <= 0.05) return this.impact(world, aim, forward, eye);

    const flight = way.length() / BULLET_SPEED;
    const velocity = way.divideScalar(flight);
    velocity.y -= 0.5 * GRAVITY * flight;
    this.spawn(muzzle, velocity, eye);
  }

  private spawn(position: THREE.Vector3, velocity: THREE.Vector3, from: THREE.Vector3): void {
    const mesh = new THREE.Group();
    mesh.name = 'bullet';
    const tracer = new THREE.Mesh(TRACER_GEOMETRY, this.tracerMaterial);
    tracer.scale.z = 0.001;
    mesh.add(new THREE.Mesh(BULLET_GEOMETRY, this.bulletMaterial), tracer);
    mesh.position.copy(position);
    mesh.lookAt(position.clone().sub(velocity));
    this.group.add(mesh);
    this.bullets.push({ position: position.clone(), velocity, travelled: 0, age: 0, from: from.clone(), mesh, tracer });
  }

  /** Move a bullet one step, checking the whole way for something in it. False when it is gone. */
  private fly(b: Bullet, dt: number, world: World): boolean {
    const next = b.position.clone().addScaledVector(b.velocity, dt);
    next.y += 0.5 * GRAVITY * dt * dt;
    const way = next.clone().sub(b.position);
    const length = way.length();
    const direction = way.divideScalar(length);
    const hit = this.cast(world, b.position, direction, length);
    this.people.nearMiss(b.position, hit ? hit.point : next, b.from);
    if (hit) {
      this.impact(world, hit, direction, b.from);
      return false;
    }
    b.position.copy(next);
    b.velocity.y += GRAVITY * dt;
    b.travelled += length;
    b.age += dt;
    b.mesh.position.copy(next);
    b.mesh.lookAt(next.clone().sub(b.velocity));
    // The tracer never reaches back past the muzzle.
    b.tracer.scale.z = Math.min(TRACER_LENGTH, b.travelled);
    return b.age < BULLET_LIFE && next.y > -1;
  }

  /** The first thing along a ray: a part of a person, or something solid. */
  private cast(world: World, from: THREE.Vector3, direction: THREE.Vector3, length: number): Target | null {
    // People's capsules are only for bumping into; their models are what bullets hit.
    const solid = world.physics.castRayAndGetNormal(new RAPIER.Ray(from, direction), length, true, undefined, undefined, undefined, this.player.rigidBody, (c) => !this.people.isPersonBody(c.parent()?.handle ?? -1));
    const person = this.people.cast(from, direction, solid ? solid.timeOfImpact : length);
    if (person) return { point: person.point, normal: direction.clone().negate(), person };
    if (!solid) return null;
    return {
      point: direction.clone().multiplyScalar(solid.timeOfImpact).add(from),
      normal: new THREE.Vector3(solid.normal.x, solid.normal.y, solid.normal.z),
      person: null,
    };
  }

  private impact(world: World, hit: Target, direction: THREE.Vector3, from: THREE.Vector3): void {
    const { point, normal, person } = hit;
    const half = world.city.ground.size / 2;
    const edge = Math.max(Math.abs(point.x), Math.abs(point.z)) > half - 0.01 && point.y > 0.01;
    const target = person ? person.person.id : edge ? 'wall' : 'ground';
    this.hits.push({ target, ...(person && { zone: person.zone }), x: round(point.x), y: round(point.y), z: round(point.z) });
    if (this.hits.length > KEPT_HITS) this.hits.shift();
    this.people.nearMiss(point, point, from);
    // Blood comes from the person (gore.ts); the walls cannot be seen, so hitting one shows nothing.
    if (person) return this.people.shoot(person, direction, from);
    if (target === 'wall') return;
    this.puff(point, normal, this.dustMaterial);
    if (normal.y > 0.9) this.mark(point);
  }

  private puff(at: THREE.Vector3, normal: THREE.Vector3, material: THREE.Material): void {
    const mesh = new THREE.Group();
    mesh.position.copy(at);
    const velocities: THREE.Vector3[] = [];
    for (let i = 0; i < 5; i++) {
      mesh.add(new THREE.Mesh(CHIP_GEOMETRY, material));
      const v = new THREE.Vector3(this.rng.range(-1, 1), this.rng.range(-1, 1), this.rng.range(-1, 1));
      velocities.push(v.addScaledVector(normal, 1.5));
    }
    this.group.add(mesh);
    this.puffs.push({ mesh, velocities, age: 0 });
  }

  private mark(at: THREE.Vector3): void {
    const mesh = new THREE.Mesh(MARK_GEOMETRY, this.markMaterial);
    mesh.position.set(at.x, at.y + 0.012, at.z);
    this.group.add(mesh);
    this.marks.push(mesh);
    if (this.marks.length > MAX_MARKS) this.group.remove(this.marks.shift()!);
  }

  private updateEffects(dt: number): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const puff = this.puffs[i];
      puff.age += dt;
      if (puff.age >= PUFF_LIFE) {
        this.group.remove(puff.mesh);
        this.puffs.splice(i, 1);
        continue;
      }
      puff.mesh.children.forEach((chip, j) => {
        const v = puff.velocities[j];
        v.y += GRAVITY * 0.4 * dt;
        chip.position.addScaledVector(v, dt);
        chip.scale.setScalar(1 - puff.age / PUFF_LIFE);
      });
    }
  }

  private remove(index: number): void {
    this.group.remove(this.bullets[index].mesh);
    this.bullets.splice(index, 1);
  }

  snapshot(): PistolSnapshot {
    return {
      rounds: this.magazine.rounds,
      reloading: this.magazine.reloading,
      shots: this.shots,
      bullets: this.bullets.map(({ position: p }) => ({ x: round(p.x), y: round(p.y), z: round(p.z) })),
      hits: this.hits.map((h) => ({ ...h })),
    };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
    for (const m of [this.bulletMaterial, this.tracerMaterial, this.dustMaterial, this.markMaterial]) m.dispose();
  }
}
