import RAPIER, { type World as PhysicsWorld } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { CityData } from './city';
import { SimClock } from './clock';
import type { GameModule } from './module';
import { Rng } from './rng';

export const GRAVITY = -9.81;

let rapierReady: Promise<void> | null = null;
/** Loads Rapier's WebAssembly once. */
export function initPhysics(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

/**
 * The simulation: clock, random numbers, physics, the three.js scene and the modules.
 * It knows nothing about the page (no DOM, no input, no rendering), so it stays testable.
 */
export class World {
  readonly clock = new SimClock();
  readonly scene = new THREE.Scene();
  readonly modules: GameModule[] = [];

  private constructor(
    readonly city: CityData,
    readonly seed: number,
    readonly rng: Rng,
    readonly physics: PhysicsWorld,
  ) {}

  static async create(city: CityData, seed = city.seed): Promise<World> {
    await initPhysics();
    const physics = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    return new World(city, seed, new Rng(seed), physics);
  }

  async add<M extends GameModule>(module: M): Promise<M> {
    if (this.modules.some((m) => m.id === module.id)) throw new Error(`Module "${module.id}" added twice`);
    this.modules.push(module);
    await module.init?.(this);
    return module;
  }

  get<M extends GameModule>(id: string): M {
    const m = this.modules.find((x) => x.id === id);
    if (!m) throw new Error(`No module "${id}"`);
    return m as M;
  }

  /** One simulation step of `dt` seconds (from `clock.tick()`). */
  step(dt: number): void {
    for (const m of this.modules) m.update?.(dt, this);
    this.physics.timestep = dt;
    this.physics.step();
    for (const m of this.modules) m.afterPhysics?.(dt, this);
  }

  dispose(): void {
    for (const m of [...this.modules].reverse()) m.dispose?.(this);
    this.modules.length = 0;
    this.physics.free();
  }
}
